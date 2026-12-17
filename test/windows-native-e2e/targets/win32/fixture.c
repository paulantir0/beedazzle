// BeeDazzle Fixture Win32: a classic Win32 window for the native-apps test rig (../../README.md).
// Built x64 and x86. Its title comes from its file name, BeeDazzleFixture<Kind>.exe → "BeeDazzle
// Fixture <Kind>" (Win32x86 → "Win32 x86"), so the AntiCheat and Elevated copies need no other
// build. If EasyAntiCheat_x64.dll sits beside it, it loads it at start: the stand-in anti-cheat
// module BeeDazzle must refuse. WM_CLOSE ends it with exit code 0.
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#include <windows.h>
#include <wchar.h>

#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(linker, "/manifestdependency:\"type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")

enum { ID_LABEL = 101, ID_BUTTON, ID_TEXT, ID_CHECK, ID_SWATCH };
static HWND label;
static int presses;

static HWND child(HWND parent, const wchar_t *cls, const wchar_t *text, DWORD style, int x, int y, int w, int h, int id) {
  return CreateWindowExW(0, cls, text, WS_CHILD | WS_VISIBLE | style, x, y, w, h, parent, (HMENU)(INT_PTR)id, GetModuleHandleW(NULL), NULL);
}

static LRESULT CALLBACK window_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
  case WM_CREATE:
    // No WM_SETFONT: the controls keep the default font (the win32 kit tests its font change on them).
    label = child(hwnd, L"STATIC", L"Fixture label", SS_LEFT, 16, 16, 300, 20, ID_LABEL);
    child(hwnd, L"BUTTON", L"Fixture button", BS_PUSHBUTTON | WS_TABSTOP, 16, 44, 140, 28, ID_BUTTON);
    child(hwnd, L"EDIT", L"Fixture text", WS_BORDER | ES_AUTOHSCROLL | WS_TABSTOP, 16, 80, 300, 22, ID_TEXT);
    child(hwnd, L"BUTTON", L"Fixture check", BS_AUTOCHECKBOX | WS_TABSTOP, 16, 110, 200, 22, ID_CHECK);
    // The swatch shows the window background (its class brush, painted by DefWindowProc).
    child(hwnd, L"BeeDazzleFixtureSwatch", L"Fixture swatch", 0, 16, 144, 448, 200, ID_SWATCH);
    return 0;
  case WM_COMMAND:
    if (LOWORD(wp) == ID_BUTTON && HIWORD(wp) == BN_CLICKED) {
      wchar_t text[32];
      swprintf(text, 32, L"Pressed %d", ++presses);
      SetWindowTextW(label, text);
      return 0;
    }
    break;
  case WM_DESTROY:
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE prev, PWSTR cmd, int show) {
  (void)prev; (void)cmd;
  wchar_t path[MAX_PATH], title[160] = L"BeeDazzle Fixture ";
  DWORD n = GetModuleFileNameW(NULL, path, MAX_PATH);
  if (!n || n >= MAX_PATH) return 2;
  wchar_t *name = wcsrchr(path, L'\\') + 1;
  // Beside the exe only, by full path: the module name is what BeeDazzle looks for.
  wchar_t dll[MAX_PATH];
  if (swprintf(dll, MAX_PATH, L"%.*lsEasyAntiCheat_x64.dll", (int)(name - path), path) > 0 && GetFileAttributesW(dll) != INVALID_FILE_ATTRIBUTES && !LoadLibraryW(dll)) return 3;
  wchar_t kind[80];
  const wchar_t *k = _wcsnicmp(name, L"BeeDazzleFixture", 16) == 0 ? name + 16 : name;
  wcsncpy_s(kind, 80, k, _TRUNCATE);
  wchar_t *dot = wcsrchr(kind, L'.');
  if (dot) *dot = 0;
  size_t len = wcslen(kind);
  if (len > 3 && _wcsicmp(kind + len - 3, L"x86") == 0) { wmemmove(kind + len - 2, kind + len - 3, 4); kind[len - 3] = L' '; }
  wcscat_s(title, 160, kind);

  WNDCLASSW swatch = { 0 };
  swatch.lpfnWndProc = DefWindowProcW;
  swatch.hInstance = instance;
  swatch.hCursor = LoadCursorW(NULL, IDC_ARROW);
  swatch.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
  swatch.lpszClassName = L"BeeDazzleFixtureSwatch";
  WNDCLASSW main = swatch;
  main.lpfnWndProc = window_proc;
  main.lpszClassName = L"BeeDazzleFixtureWindow";
  if (!RegisterClassW(&swatch) || !RegisterClassW(&main)) return 4;

  RECT rect = { 0, 0, 480, 360 };
  DWORD style = WS_OVERLAPPEDWINDOW & ~(WS_THICKFRAME | WS_MAXIMIZEBOX);
  AdjustWindowRect(&rect, style, FALSE);
  HWND hwnd = CreateWindowExW(0, L"BeeDazzleFixtureWindow", title, style, CW_USEDEFAULT, CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top, NULL, NULL, instance, NULL);
  if (!hwnd) return 5;
  ShowWindow(hwnd, show);
  UpdateWindow(hwnd);
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    if (!IsDialogMessageW(hwnd, &msg)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
  }
  return 0;
}
