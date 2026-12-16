// Win32 fixture for the kit tests: the same window, titles and ids as win-testrig's fixtures
// (test/windows-native-e2e/targets/). Built by .github/workflows/windows-kits.yml with MSVC, x64 and x86.
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <stdio.h>
#pragma comment(linker, "\"/manifestdependency:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")

static HWND label;
static int presses;

static LRESULT CALLBACK Swatch(HWND h, UINT m, WPARAM w, LPARAM l) { return DefWindowProcW(h, m, w, l); }

static LRESULT CALLBACK Main(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
  case WM_CREATE: {
    HFONT font = (HFONT)GetStockObject(DEFAULT_GUI_FONT);
    HWND controls[5];
    controls[0] = label = CreateWindowW(L"STATIC", L"Fixture label", WS_CHILD | WS_VISIBLE, 16, 16, 240, 22, h, (HMENU)101, NULL, NULL);
    controls[1] = CreateWindowW(L"BUTTON", L"Fixture button", WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON, 16, 44, 140, 30, h, (HMENU)102, NULL, NULL);
    controls[2] = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", L"Fixture text", WS_CHILD | WS_VISIBLE | WS_TABSTOP | ES_AUTOHSCROLL, 16, 82, 240, 24, h, (HMENU)103, NULL, NULL);
    controls[3] = CreateWindowW(L"BUTTON", L"Fixture check", WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX, 16, 114, 160, 22, h, (HMENU)104, NULL, NULL);
    controls[4] = CreateWindowW(L"BeeDazzleSwatch", L"", WS_CHILD | WS_VISIBLE, 16, 144, 160, 100, h, (HMENU)105, NULL, NULL);
    for (int i = 0; i < 5; i++) SendMessageW(controls[i], WM_SETFONT, (WPARAM)font, TRUE);
    return 0;
  }
  case WM_COMMAND:
    if (LOWORD(w) == 102 && HIWORD(w) == BN_CLICKED) {
      wchar_t text[64];
      swprintf(text, 64, L"Pressed %d", ++presses);
      SetWindowTextW(label, text);
    }
    return 0;
  case WM_DESTROY:
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(h, m, w, l);
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR command, int show) {
  (void)previous; (void)command;
  SetProcessDPIAware();
  WNDCLASSW swatch = { 0 };
  swatch.lpfnWndProc = Swatch; swatch.hInstance = instance; swatch.lpszClassName = L"BeeDazzleSwatch";
  swatch.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1); swatch.hCursor = LoadCursorW(NULL, IDC_ARROW);
  RegisterClassW(&swatch);
  WNDCLASSW main = { 0 };
  main.lpfnWndProc = Main; main.hInstance = instance; main.lpszClassName = L"BeeDazzleFixture";
  main.hbrBackground = (HBRUSH)(COLOR_BTNFACE + 1); main.hCursor = LoadCursorW(NULL, IDC_ARROW);
  RegisterClassW(&main);
  const wchar_t *title = sizeof(void *) == 8 ? L"BeeDazzle Fixture Win32" : L"BeeDazzle Fixture Win32 x86";
  HWND window = CreateWindowW(L"BeeDazzleFixture", title, WS_OVERLAPPEDWINDOW | WS_VISIBLE, 80, 80, 440, 320, NULL, NULL, instance, NULL);
  ShowWindow(window, show);
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    if (!IsDialogMessageW(window, &msg)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
  }
  return 0;
}
