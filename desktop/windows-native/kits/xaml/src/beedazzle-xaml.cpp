// BeeDazzle's XAML helper (beedazzle-xaml.dll), loaded by the xaml kit into UWP, WinUI 2 and WinUI 3
// apps. It uses the documented XAML diagnostics API from the Windows SDK (xamlom.h): the kit calls
// BdXamlStart, which asks the app's XAML framework (InitializeXamlDiagnosticsEx) to load this DLL as
// its tool attach point (TAP); the framework then hands us IVisualTreeService3 and reports every
// element. The kit reads the tree as JSON and sets or restores properties through the exports
// below, on the element's UI thread. Acting on controls goes through UI Automation on a worker
// thread of our own, never on a UI thread.
// Built by .github/workflows/windows-kits.yml: cl /LD /EHsc /O2 beedazzle-xaml.cpp /link /DEF:beedazzle-xaml.def
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <ocidl.h>
#include <xamlom.h>
#include <UIAutomation.h>
#include <psapi.h>
#include <algorithm>
#include <atomic>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
#pragma comment(lib, "uuid.lib")

// {B33DA221-7E57-4C1A-9F3B-6B0A5E1D2C01}
static const CLSID CLSID_BeeTap = { 0xb33da221, 0x7e57, 0x4c1a, { 0x9f, 0x3b, 0x6b, 0x0a, 0x5e, 0x1d, 0x2c, 0x01 } };

namespace {

struct Node {
  InstanceHandle parent = 0;
  std::wstring type, name;
  DWORD thread = 0;
  std::vector<InstanceHandle> children;
};

std::mutex lock;
std::unordered_map<InstanceHandle, Node> nodes;
std::vector<InstanceHandle> roots;
IVisualTreeService3 *service = nullptr;
IXamlDiagnostics *diagnostics = nullptr;
std::atomic<int> state{0};  // 0 not started, 1 starting, 2 connected, -1 failed
std::atomic<HRESULT> startResult{S_OK};
std::wstring lastError;
std::wstring helperPath, xamlModule;  // xamlModule: what the kit asked for, kept for older kits

// keep holds the previous value object: diagnostics handles are weak, and a value we replaced can
// lose its handle before we put it back.
struct Change { InstanceHandle element; unsigned index; InstanceHandle previous; bool local; InstanceHandle effective; IInspectable *keep; };
std::vector<Change> changes;  // token = position + 1
struct Resource { InstanceHandle dictionary; InstanceHandle key; };
std::vector<Resource> resources;

void fail(const std::wstring &what, HRESULT hr) {
  wchar_t code[16];
  swprintf_s(code, L"0x%08X", static_cast<unsigned>(hr));
  lastError = what + L" (" + code + L")";
}

void json(std::wstring &out, const std::wstring &text) {
  out += L'"';
  for (wchar_t c : text) {
    switch (c) {
      case L'"': out += L"\\\""; break;
      case L'\\': out += L"\\\\"; break;
      case L'\n': out += L"\\n"; break;
      case L'\r': out += L"\\r"; break;
      case L'\t': out += L"\\t"; break;
      default:
        if (c < 0x20) { wchar_t b[8]; swprintf_s(b, L"\\u%04x", c); out += b; }
        else out += c;
    }
  }
  out += L'"';
}

int copyOut(const std::wstring &text, wchar_t *buffer, int capacity) {
  const int needed = static_cast<int>(text.size()) + 1;
  if (!buffer || capacity < needed) return needed;
  memcpy(buffer, text.c_str(), needed * sizeof(wchar_t));
  return needed;
}

void forget(InstanceHandle handle) {
  auto it = nodes.find(handle);
  if (it == nodes.end()) return;
  std::vector<InstanceHandle> kids = it->second.children;
  nodes.erase(it);
  for (InstanceHandle kid : kids) forget(kid);
}

void detach(InstanceHandle handle, InstanceHandle parent) {
  if (parent) {
    auto p = nodes.find(parent);
    if (p != nodes.end()) { auto &c = p->second.children; c.erase(std::remove(c.begin(), c.end(), handle), c.end()); }
  } else {
    roots.erase(std::remove(roots.begin(), roots.end(), handle), roots.end());
  }
}

class Sink : public IVisualTreeServiceCallback2 {
  LONG refs = 1;
 public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void **out) override {
    if (riid == __uuidof(IUnknown) || riid == __uuidof(IVisualTreeServiceCallback) || riid == __uuidof(IVisualTreeServiceCallback2)) {
      *out = static_cast<IVisualTreeServiceCallback2 *>(this);
      AddRef();
      return S_OK;
    }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }
  ULONG STDMETHODCALLTYPE Release() override { LONG r = InterlockedDecrement(&refs); if (!r) delete this; return r; }
  HRESULT STDMETHODCALLTYPE OnVisualTreeChange(ParentChildRelation relation, VisualElement element, VisualMutationType mutation) override {
    std::lock_guard<std::mutex> guard(lock);
    if (mutation == Add) {
      auto existing = nodes.find(element.Handle);
      if (existing != nodes.end()) detach(element.Handle, existing->second.parent);
      Node &node = nodes[element.Handle];
      node.parent = relation.Parent;
      node.type = element.Type ? element.Type : L"";
      node.name = element.Name ? element.Name : L"";
      node.thread = GetCurrentThreadId();
      if (relation.Parent) {
        auto &siblings = nodes[relation.Parent].children;
        siblings.insert(siblings.begin() + std::min<size_t>(relation.ChildIndex, siblings.size()), element.Handle);
      } else if (std::find(roots.begin(), roots.end(), element.Handle) == roots.end()) {
        roots.push_back(element.Handle);
      }
    } else if (mutation == Remove) {
      auto it = nodes.find(element.Handle);
      if (it != nodes.end()) { detach(element.Handle, it->second.parent); forget(element.Handle); }
    }
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE OnElementStateChanged(InstanceHandle, VisualElementState, LPCWSTR) override { return S_OK; }
};

DWORD WINAPI Advise(LPVOID) {
  // AdviseVisualTreeChange waits for the UI thread, so it must not run on the thread that called SetSite.
  Sink *sink = new Sink();
  HRESULT hr = service->AdviseVisualTreeChange(sink);
  sink->Release();
  startResult = hr;
  if (FAILED(hr)) fail(L"XAML diagnostics did not report the tree", hr);
  state = SUCCEEDED(hr) ? 2 : -1;
  return 0;
}

class Tap : public IObjectWithSite {
  LONG refs = 1;
  IUnknown *site = nullptr;
 public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void **out) override {
    if (riid == __uuidof(IUnknown) || riid == __uuidof(IObjectWithSite)) { *out = static_cast<IObjectWithSite *>(this); AddRef(); return S_OK; }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }
  ULONG STDMETHODCALLTYPE Release() override { LONG r = InterlockedDecrement(&refs); if (!r) delete this; return r; }
  HRESULT STDMETHODCALLTYPE SetSite(IUnknown *unknown) override {
    if (site) site->Release();
    site = unknown;
    if (!site) return S_OK;
    site->AddRef();
    IXamlDiagnostics *d = nullptr;
    IVisualTreeService3 *v = nullptr;
    site->QueryInterface(__uuidof(IXamlDiagnostics), reinterpret_cast<void **>(&d));
    HRESULT hr = site->QueryInterface(__uuidof(IVisualTreeService3), reinterpret_cast<void **>(&v));
    if (FAILED(hr)) { if (d) d->Release(); startResult = hr; fail(L"This XAML version has no IVisualTreeService3", hr); state = -1; return S_OK; }
    diagnostics = d;
    service = v;
    HANDLE thread = CreateThread(nullptr, 0, Advise, nullptr, 0, nullptr);
    if (thread) CloseHandle(thread); else { startResult = HRESULT_FROM_WIN32(GetLastError()); state = -1; }
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetSite(REFIID riid, void **out) override { return site ? site->QueryInterface(riid, out) : E_FAIL; }
};

class Factory : public IClassFactory {
 public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void **out) override {
    if (riid == __uuidof(IUnknown) || riid == __uuidof(IClassFactory)) { *out = static_cast<IClassFactory *>(this); return S_OK; }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 2; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown *outer, REFIID riid, void **out) override {
    if (outer) return CLASS_E_NOAGGREGATION;
    Tap *tap = new Tap();
    HRESULT hr = tap->QueryInterface(riid, out);
    tap->Release();
    return hr;
  }
  HRESULT STDMETHODCALLTYPE LockServer(BOOL) override { return S_OK; }
} factory;

typedef HRESULT(WINAPI *InitializeXamlDiagnosticsExFn)(LPCWSTR, DWORD, LPCWSTR, LPCWSTR, CLSID, LPCWSTR);

std::atomic<int> connectedFramework{0};  // 1 system XAML (UWP, WinUI 2, XAML Islands), 3 WinUI 3

std::wstring baseName(const std::wstring &path) { return path.substr(path.find_last_of(L"\\/") + 1); }
bool same(const std::wstring &a, const wchar_t *b) { return _wcsicmp(a.c_str(), b) == 0; }

// Where diagnostics can start, from the modules this process has actually loaded (never a fixed
// folder): system XAML exports InitializeXamlDiagnosticsEx from Windows.UI.Xaml.dll; WinUI 3 (the
// Windows App SDK, app-local or from its framework package) from Microsoft.Internal.FrameworkUdk.dll
// beside its Microsoft.UI.Xaml.dll. WinUI 2 is a controls library with the same Microsoft.UI.Xaml.dll
// name on top of system XAML, and exports none: it never decides anything here.
struct Entry { InitializeXamlDiagnosticsExFn initialize; std::wstring module; int framework; };
std::vector<Entry> findEntries(std::wstring &loaded) {
  std::vector<Entry> winui, system;
  HMODULE modules[1024];
  DWORD bytes = 0;
  if (!K32EnumProcessModules(GetCurrentProcess(), modules, sizeof(modules), &bytes)) return {};
  for (DWORD i = 0; i < bytes / sizeof(HMODULE) && i < 1024; i++) {
    wchar_t path[MAX_PATH];
    DWORD n = GetModuleFileNameW(modules[i], path, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) continue;
    std::wstring file(path, n), name = baseName(file);
    const bool udk = same(name, L"Microsoft.Internal.FrameworkUdk.dll"), wux = same(name, L"Windows.UI.Xaml.dll"), mux = same(name, L"Microsoft.UI.Xaml.dll");
    if (!udk && !wux && !mux) continue;
    loaded += (loaded.empty() ? L"" : L"; ") + file;
    auto initialize = reinterpret_cast<InitializeXamlDiagnosticsExFn>(GetProcAddress(modules[i], "InitializeXamlDiagnosticsEx"));
    if (initialize) (wux ? system : winui).push_back({ initialize, file, wux ? 1 : 3 });
    if (mux) {
      // A WinUI 3 Microsoft.UI.Xaml.dll has its FrameworkUdk beside it, loaded or not yet.
      std::wstring beside = file.substr(0, file.size() - name.size()) + L"Microsoft.Internal.FrameworkUdk.dll";
      if (GetFileAttributesW(beside.c_str()) != INVALID_FILE_ATTRIBUTES) {
        HMODULE udkModule = LoadLibraryExW(beside.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
        auto found = udkModule ? reinterpret_cast<InitializeXamlDiagnosticsExFn>(GetProcAddress(udkModule, "InitializeXamlDiagnosticsEx")) : nullptr;
        if (found) winui.push_back({ found, beside, 3 });
      }
    }
  }
  // WinUI 3 first (a WinUI 3 app may also have system XAML loaded for a dialog), then system XAML.
  winui.insert(winui.end(), system.begin(), system.end());
  return winui;
}

DWORD WINAPI Start(LPVOID) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  std::wstring loaded, tried;
  std::vector<Entry> entries = findEntries(loaded);
  if (entries.empty()) {
    startResult = HRESULT_FROM_WIN32(ERROR_PROC_NOT_FOUND);
    fail(L"No XAML framework loaded in this app starts diagnostics (loaded: " + (loaded.empty() ? std::wstring(L"none") : loaded) + L")", startResult);
    state = -1;
    return 0;
  }
  HRESULT hr = E_FAIL;
  // The end point names the framework's diagnostics port: VisualDiagConnection<n> for system XAML,
  // WinUIVisualDiagConnection<n> for WinUI 3. A port that does not exist (that framework is loaded
  // but shows nothing) or one another tool holds gives an error; try the next.
  for (const Entry &entry : entries) {
    const wchar_t *families[] = { entry.framework == 3 ? L"WinUIVisualDiagConnection" : L"VisualDiagConnection",
                                  entry.framework == 3 ? L"VisualDiagConnection" : L"WinUIVisualDiagConnection" };
    for (const wchar_t *family : families) {
      for (int n = 1; n <= 8 && FAILED(hr); n++) {
        wchar_t endpoint[64];
        swprintf_s(endpoint, L"%s%d", family, n);
        hr = entry.initialize(endpoint, GetCurrentProcessId(), L"", helperPath.c_str(), CLSID_BeeTap, nullptr);
      }
      if (SUCCEEDED(hr)) break;
    }
    if (SUCCEEDED(hr)) { connectedFramework = entry.framework; break; }
    wchar_t code[16];
    swprintf_s(code, L"0x%08X", static_cast<unsigned>(hr));
    tried += (tried.empty() ? L"" : L"; ") + baseName(entry.module) + L" " + code;
  }
  if (FAILED(hr)) { startResult = hr; fail(L"No XAML diagnostics port answered (" + tried + L")", hr); state = -1; }
  return 0;
}

struct Chain {
  unsigned sourceCount = 0, valueCount = 0;
  PropertyChainSource *sources = nullptr;
  PropertyChainValue *values = nullptr;
  ~Chain() {
    for (unsigned i = 0; i < sourceCount; i++) {
      SysFreeString(sources[i].TargetType); SysFreeString(sources[i].Name);
      SysFreeString(sources[i].SrcInfo.FileName); SysFreeString(sources[i].SrcInfo.Hash);
    }
    for (unsigned i = 0; i < valueCount; i++) {
      SysFreeString(values[i].Type); SysFreeString(values[i].DeclaringType); SysFreeString(values[i].ValueType);
      SysFreeString(values[i].ItemType); SysFreeString(values[i].Value); SysFreeString(values[i].PropertyName);
    }
    CoTaskMemFree(sources);
    CoTaskMemFree(values);
  }
  // The value in effect for a property (the first one not overridden).
  const PropertyChainValue *effective(const wchar_t *name) const {
    for (unsigned i = 0; i < valueCount; i++)
      if (!values[i].Overridden && values[i].PropertyName && _wcsicmp(values[i].PropertyName, name) == 0) return &values[i];
    return nullptr;
  }
};

std::wstring concrete(const std::wstring &type) {
  // A brush given as "#RRGGBB" needs a concrete brush type.
  const std::wstring brush = L".Media.Brush";
  if (type.size() > brush.size() && type.compare(type.size() - brush.size(), brush.size(), brush) == 0)
    return type.substr(0, type.size() - 5) + L"SolidColorBrush";
  if (type == L"Object") return L"String";
  return type;
}

HRESULT create(const std::wstring &type, const wchar_t *value, InstanceHandle *out) {
  BSTR t = SysAllocString(type.c_str()), v = SysAllocString(value);
  HRESULT hr = service->CreateInstance(t, v, out);
  SysFreeString(t); SysFreeString(v);
  return hr;
}

struct Uia {
  HWND window; std::wstring automationId, name, action, value; HRESULT result = E_FAIL; std::wstring error; int state = -1;
};

DWORD WINAPI UiaWork(LPVOID parameter) {
  Uia &job = *static_cast<Uia *>(parameter);
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  IUIAutomation *uia = nullptr;
  IUIAutomationElement *root = nullptr, *element = nullptr;
  IUIAutomationCondition *condition = nullptr;
  VARIANT v; VariantInit(&v);
  HRESULT hr = CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, __uuidof(IUIAutomation), reinterpret_cast<void **>(&uia));
  if (SUCCEEDED(hr)) hr = uia->ElementFromHandle(job.window, &root);
  if (SUCCEEDED(hr)) {
    const bool byId = !job.automationId.empty();
    v.vt = VT_BSTR;
    v.bstrVal = SysAllocString(byId ? job.automationId.c_str() : job.name.c_str());
    hr = uia->CreatePropertyCondition(byId ? UIA_AutomationIdPropertyId : UIA_NamePropertyId, v, &condition);
  }
  if (SUCCEEDED(hr)) hr = root->FindFirst(TreeScope_Subtree, condition, &element);
  if (SUCCEEDED(hr) && !element) { hr = E_FAIL; job.error = L"UI Automation cannot see that element"; }
  if (SUCCEEDED(hr)) {
    if (job.action == L"invoke") {
      IUIAutomationInvokePattern *p = nullptr;
      hr = element->GetCurrentPatternAs(UIA_InvokePatternId, __uuidof(IUIAutomationInvokePattern), reinterpret_cast<void **>(&p));
      if (SUCCEEDED(hr) && p) { hr = p->Invoke(); p->Release(); } else { hr = E_NOINTERFACE; job.error = L"That element cannot be invoked"; }
    } else if (job.action == L"toggle") {
      IUIAutomationTogglePattern *p = nullptr;
      hr = element->GetCurrentPatternAs(UIA_TogglePatternId, __uuidof(IUIAutomationTogglePattern), reinterpret_cast<void **>(&p));
      if (SUCCEEDED(hr) && p) {
        ToggleState before = ToggleState_Indeterminate, now = ToggleState_Indeterminate;
        p->get_CurrentToggleState(&before);
        hr = p->Toggle();
        // The new state lands on the UI thread a moment later.
        for (int n = 0; SUCCEEDED(hr) && n < 40; n++) {
          if (SUCCEEDED(p->get_CurrentToggleState(&now))) { job.state = now; if (now != before) break; }
          Sleep(25);
        }
        p->Release();
      } else { hr = E_NOINTERFACE; job.error = L"That element cannot be toggled"; }
    } else if (job.action == L"set-value") {
      IUIAutomationValuePattern *p = nullptr;
      hr = element->GetCurrentPatternAs(UIA_ValuePatternId, __uuidof(IUIAutomationValuePattern), reinterpret_cast<void **>(&p));
      if (SUCCEEDED(hr) && p) { BSTR b = SysAllocString(job.value.c_str()); hr = p->SetValue(b); SysFreeString(b); p->Release(); }
      else { hr = E_NOINTERFACE; job.error = L"That element takes no value"; }
    } else if (job.action == L"select") {
      IUIAutomationSelectionItemPattern *p = nullptr;
      hr = element->GetCurrentPatternAs(UIA_SelectionItemPatternId, __uuidof(IUIAutomationSelectionItemPattern), reinterpret_cast<void **>(&p));
      if (SUCCEEDED(hr) && p) { hr = p->Select(); p->Release(); } else { hr = E_NOINTERFACE; job.error = L"That element cannot be selected"; }
    } else if (job.action == L"focus") {
      hr = element->SetFocus();
    } else {
      hr = E_INVALIDARG; job.error = L"Unknown action";
    }
  }
  VariantClear(&v);
  if (element) element->Release();
  if (condition) condition->Release();
  if (root) root->Release();
  if (uia) uia->Release();
  CoUninitialize();
  job.result = hr;
  return 0;
}

}  // namespace

STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, void **out) {
  if (clsid == CLSID_BeeTap) return factory.QueryInterface(riid, out);
  *out = nullptr;
  return CLASS_E_CLASSNOTAVAILABLE;
}
STDAPI DllCanUnloadNow() { return S_FALSE; }  // the framework keeps our TAP for the app's lifetime

// Starts the connection (once per process). path: this DLL; module: unused (the framework is found
// from the loaded modules). Returns at once; BdXamlState says when the tree is there.
extern "C" HRESULT __cdecl BdXamlStart(const wchar_t *path, const wchar_t *module) {
  int expected = 0;
  if (!state.compare_exchange_strong(expected, 1)) return state == -1 ? startResult.load() : S_OK;
  helperPath = path;
  xamlModule = module ? module : L"";
  HANDLE thread = CreateThread(nullptr, 0, Start, nullptr, 0, nullptr);
  if (!thread) { state = -1; startResult = HRESULT_FROM_WIN32(GetLastError()); return startResult; }
  CloseHandle(thread);
  return S_OK;
}

// 2 connected, 1 starting, 0 not started, -1 failed (BdXamlError says why).
extern "C" int __cdecl BdXamlState() { return state; }

// The framework connected to: 1 system XAML (UWP, WinUI 2, XAML Islands), 3 WinUI 3, 0 not yet.
extern "C" int __cdecl BdXamlFramework() { return connectedFramework; }

extern "C" int __cdecl BdXamlError(wchar_t *buffer, int capacity) { std::lock_guard<std::mutex> guard(lock); return copyOut(lastError, buffer, capacity); }

// The whole tree as JSON: {"roots":["id"],"nodes":[{"h":"id","p":"parent id or 0","t":type,"n":x:Name,"th":thread,"c":["child id"]}]}.
// Returns the length needed (with the terminating zero); copies only when it fits.
extern "C" int __cdecl BdXamlTree(wchar_t *buffer, int capacity) {
  std::lock_guard<std::mutex> guard(lock);
  std::wstring out = L"{\"roots\":[";
  for (size_t i = 0; i < roots.size(); i++) out += (i ? L",\"" : L"\"") + std::to_wstring(roots[i]) + L"\"";  // quoted: 64-bit ids
  out += L"],\"nodes\":[";
  bool first = true;
  for (auto &entry : nodes) {
    if (!first) out += L",";
    first = false;
    out += L"{\"h\":\"" + std::to_wstring(entry.first) + L"\",\"p\":\"" + std::to_wstring(entry.second.parent) + L"\",\"t\":";
    json(out, entry.second.type);
    out += L",\"n\":";
    json(out, entry.second.name);
    out += L",\"th\":" + std::to_wstring(entry.second.thread) + L",\"c\":[";
    for (size_t i = 0; i < entry.second.children.size(); i++) out += (i ? L",\"" : L"\"") + std::to_wstring(entry.second.children[i]) + L"\"";
    out += L"]}";
  }
  out += L"]}";
  return copyOut(out, buffer, capacity);
}

// Effective values of some properties ("Text|Content|ActualWidth"), as a JSON object of strings.
// Run on the element's UI thread.
extern "C" int __cdecl BdXamlGet(unsigned __int64 element, const wchar_t *names, wchar_t *buffer, int capacity) {
  if (state != 2) return -1;
  Chain chain;
  HRESULT hr = service->GetPropertyValuesChain(element, &chain.sourceCount, &chain.sources, &chain.valueCount, &chain.values);
  if (FAILED(hr)) { std::lock_guard<std::mutex> guard(lock); fail(L"Could not read the element's properties", hr); return -1; }
  std::wstring out = L"{", list = names, name;
  bool first = true;
  for (size_t i = 0; i <= list.size(); i++) {
    if (i < list.size() && list[i] != L'|') { name += list[i]; continue; }
    const PropertyChainValue *value = name.empty() ? nullptr : chain.effective(name.c_str());
    if (value && value->Value) {
      if (!first) out += L",";
      first = false;
      json(out, name);
      out += L":";
      json(out, value->Value);
      out += L",";
      json(out, name + L"@type");
      out += L":";
      json(out, value->ValueType ? value->ValueType : L"");
      // Where the value comes from: "local" when set on the element itself.
      const bool local = value->PropertyChainIndex < chain.sourceCount && chain.sources[value->PropertyChainIndex].Source == BaseValueSourceLocal;
      out += L",";
      json(out, name + L"@source");
      out += local ? L":\"local\"" : L":\"other\"";
    }
    name.clear();
  }
  out += L"}";
  return copyOut(out, buffer, capacity);
}

// Sets a property from a string ("#1E3A5F", "16", "Collapsed") and gives a token for BdXamlRestore.
// Run on the element's UI thread.
extern "C" HRESULT __cdecl BdXamlSet(unsigned __int64 element, const wchar_t *name, const wchar_t *value, int *token) {
  if (state != 2) return E_NOT_VALID_STATE;
  Chain chain;
  HRESULT hr = service->GetPropertyValuesChain(element, &chain.sourceCount, &chain.sources, &chain.valueCount, &chain.values);
  if (FAILED(hr)) { std::lock_guard<std::mutex> guard(lock); fail(L"Could not read the element's properties", hr); return hr; }
  // The chain lists the element's properties with their indexes; GetPropertyIndex does not know
  // every property (WinUI 3 refuses Panel.Background, for one).
  const PropertyChainValue *current = chain.effective(name);
  unsigned index = 0;
  if (current) index = current->Index;
  else if (FAILED(hr = service->GetPropertyIndex(element, name, &index))) {
    std::wstring known;
    for (unsigned i = 0; i < chain.valueCount && known.size() < 400; i++)
      if (chain.values[i].PropertyName && !chain.values[i].Overridden) known += (known.empty() ? L"" : L", ") + std::wstring(chain.values[i].PropertyName);
    std::lock_guard<std::mutex> guard(lock);
    fail(std::wstring(L"This element has no property ") + name + L"; it has " + (known.empty() ? L"none listed" : known), hr);
    return hr;
  }
  if (!current) { std::lock_guard<std::mutex> guard(lock); fail(std::wstring(L"Could not find the type of ") + name, E_FAIL); return E_FAIL; }
  const bool local = current->PropertyChainIndex < chain.sourceCount && chain.sources[current->PropertyChainIndex].Source == BaseValueSourceLocal;
  // The value in effect now: the local one to put back, or (if clearing is refused) what to set.
  InstanceHandle previous = 0;
  if (FAILED(service->GetProperty(element, index, &previous))) previous = 0;
  InstanceHandle created = 0;
  hr = create(concrete(current->Type ? current->Type : L"String"), value, &created);
  if (FAILED(hr)) { std::lock_guard<std::mutex> guard(lock); fail(std::wstring(L"\"") + value + L"\" is not a value for " + name, hr); return hr; }
  hr = service->SetProperty(element, created, index);
  if (FAILED(hr)) { std::lock_guard<std::mutex> guard(lock); fail(std::wstring(L"Could not set ") + name, hr); return hr; }
  std::lock_guard<std::mutex> guard(lock);
  IInspectable *keep = nullptr;
  if (previous && diagnostics && FAILED(diagnostics->GetIInspectableFromHandle(previous, &keep))) keep = nullptr;
  changes.push_back({ element, index, local ? previous : 0, local && previous != 0, previous, keep });
  *token = static_cast<int>(changes.size());
  return S_OK;
}

// Puts a property back: its old local value, or no local value at all. Run on the element's UI thread.
extern "C" HRESULT __cdecl BdXamlRestore(int token) {
  if (state != 2) return E_NOT_VALID_STATE;
  Change change;
  {
    std::lock_guard<std::mutex> guard(lock);
    if (token < 1 || token > static_cast<int>(changes.size())) return E_INVALIDARG;
    change = changes[token - 1];
    if (!change.element) return S_FALSE;
    changes[token - 1].element = 0;
    if (nodes.find(change.element) == nodes.end()) { if (change.keep) change.keep->Release(); return S_FALSE; }  // the element is gone
  }
  HRESULT hr = S_OK, cleared = S_OK;
  // The previous value's handle, registered again from the object we kept alive.
  InstanceHandle again = 0;
  if (change.keep) {
    if (FAILED(diagnostics->GetHandleFromIInspectable(change.keep, &again)) || !again) diagnostics->RegisterInstance(change.keep, &again);
    change.keep->Release();
    if (again) { change.previous = change.local ? again : 0; change.effective = again; }
  }
  if (change.local) {
    hr = service->SetProperty(change.element, change.previous, change.index);
    // A value the framework set from a theme resource cannot always be recreated; then at least
    // take ours away (S_FALSE: the element is left with its default).
    if (FAILED(hr) && SUCCEEDED(cleared = service->ClearProperty(change.element, change.index))) {
      std::lock_guard<std::mutex> guard(lock);
      fail(L"Could not put the original value back; the element has its default now", hr);
      return S_FALSE;
    }
  } else {
    hr = cleared = service->ClearProperty(change.element, change.index);
    // WinUI 3 refuses to clear some properties it let us set; then set the value that was in effect
    // (handle 0 stands for null, an unset Background).
    if (FAILED(hr)) hr = service->SetProperty(change.element, change.effective, change.index);
  }
  if (FAILED(hr)) {
    std::lock_guard<std::mutex> guard(lock);
    auto it = nodes.find(change.element);
    wchar_t detail[160];
    swprintf_s(detail, L" (%s, property %u, local %d, clear 0x%08X, value %llu)", it == nodes.end() ? L"gone" : it->second.type.c_str(), change.index, change.local ? 1 : 0, static_cast<unsigned>(cleared), change.effective);
    fail(std::wstring(L"Could not put the value back") + detail, hr);
  }
  return hr;
}

// Adds a resource to the app's resources (Application.Resources). Run on the app's UI thread.
extern "C" HRESULT __cdecl BdXamlAddResource(const wchar_t *key, const wchar_t *type, const wchar_t *value, int *token) {
  if (state != 2 || !diagnostics) return E_NOT_VALID_STATE;
  IInspectable *app = nullptr;
  HRESULT hr = diagnostics->GetApplication(&app);
  InstanceHandle appHandle = 0, dictionary = 0, keyHandle = 0, valueHandle = 0;
  unsigned index = 0;
  if (SUCCEEDED(hr) && app) hr = diagnostics->GetHandleFromIInspectable(app, &appHandle);
  if (app) app->Release();
  if (SUCCEEDED(hr)) {
    Chain chain;
    const PropertyChainValue *resourcesValue = nullptr;
    if (SUCCEEDED(service->GetPropertyValuesChain(appHandle, &chain.sourceCount, &chain.sources, &chain.valueCount, &chain.values)) && (resourcesValue = chain.effective(L"Resources")))
      index = resourcesValue->Index;
    else hr = service->GetPropertyIndex(appHandle, L"Resources", &index);
  }
  if (SUCCEEDED(hr)) hr = service->GetProperty(appHandle, index, &dictionary);
  if (FAILED(hr) || !dictionary) { std::lock_guard<std::mutex> guard(lock); fail(L"This app has no resources to add to", FAILED(hr) ? hr : E_FAIL); return FAILED(hr) ? hr : E_FAIL; }
  for (const wchar_t *keyType : { L"String", L"Windows.Foundation.String", L"System.String" }) {
    hr = create(keyType, key, &keyHandle);
    if (SUCCEEDED(hr)) break;
  }
  if (SUCCEEDED(hr)) hr = create(type, value, &valueHandle);
  if (FAILED(hr)) { std::lock_guard<std::mutex> guard(lock); fail(std::wstring(L"\"") + value + L"\" is not a " + type, hr); return hr; }
  service->RemoveDictionaryItem(dictionary, keyHandle);
  hr = service->AddDictionaryItem(dictionary, keyHandle, valueHandle);
  if (FAILED(hr)) { std::lock_guard<std::mutex> guard(lock); fail(std::wstring(L"Could not add the resource ") + key, hr); return hr; }
  std::lock_guard<std::mutex> guard(lock);
  resources.push_back({ dictionary, keyHandle });
  *token = static_cast<int>(resources.size());
  return S_OK;
}

extern "C" HRESULT __cdecl BdXamlRemoveResource(int token) {
  if (state != 2) return E_NOT_VALID_STATE;
  Resource resource;
  {
    std::lock_guard<std::mutex> guard(lock);
    if (token < 1 || token > static_cast<int>(resources.size())) return E_INVALIDARG;
    resource = resources[token - 1];
    if (!resource.dictionary) return S_FALSE;
    resources[token - 1].dictionary = 0;
  }
  return service->RemoveDictionaryItem(resource.dictionary, resource.key);
}

// Acts on the element of `window` with this automation id (or, without one, this name) through UI
// Automation, on a worker thread of our own. Must not be called on a UI thread. After toggle, *state
// is the new toggle state (0 off, 1 on, 2 indeterminate).
extern "C" HRESULT __cdecl BdXamlAct(HWND window, const wchar_t *automationId, const wchar_t *name, const wchar_t *action, const wchar_t *value, int *state) {
  Uia *job = new Uia{ window, automationId ? automationId : L"", name ? name : L"", action ? action : L"", value ? value : L"" };
  HANDLE thread = CreateThread(nullptr, 0, UiaWork, job, 0, nullptr);
  if (!thread) { delete job; return HRESULT_FROM_WIN32(GetLastError()); }
  // A worker still busy after 15 s keeps its job (leaked) so it never writes into freed memory.
  if (WaitForSingleObject(thread, 15000) != WAIT_OBJECT_0) { CloseHandle(thread); return HRESULT_FROM_WIN32(ERROR_TIMEOUT); }
  CloseHandle(thread);
  const HRESULT result = job->result;
  if (state) *state = job->state;
  if (FAILED(result)) { std::lock_guard<std::mutex> guard(lock); fail(job->error.empty() ? L"UI Automation could not do that" : job->error, result); }
  delete job;
  return result;
}

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID) {
  if (reason == DLL_PROCESS_ATTACH) DisableThreadLibraryCalls(instance);
  return TRUE;
}
