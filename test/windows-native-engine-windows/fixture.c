// A packaged test app for the native engine (packaged.ps1 builds it once per package, with TITLE
// defined): one window with a label and a button. Pressing the button counts in the label.
#include <windows.h>

static HWND label;
static int presses;

static LRESULT CALLBACK proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
  case WM_CREATE:
    label = CreateWindowW(L"STATIC", L"Fixture label", WS_CHILD | WS_VISIBLE, 20, 20, 240, 24, hwnd, (HMENU)1, NULL, NULL);
    CreateWindowW(L"BUTTON", L"Fixture button", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON, 20, 60, 160, 32, hwnd, (HMENU)2, NULL, NULL);
    return 0;
  case WM_COMMAND:
    if (LOWORD(wp) == 2) { wchar_t text[32]; wsprintfW(text, L"Pressed %d", ++presses); SetWindowTextW(label, text); }
    return 0;
  case WM_DESTROY:
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR command, int show) {
  WNDCLASSW wc = { 0 };
  MSG msg;
  (void)previous; (void)command; (void)show;
  wc.lpfnWndProc = proc;
  wc.hInstance = instance;
  wc.lpszClassName = L"BeeDazzleFixturePackaged";
  wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
  wc.hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW);
  RegisterClassW(&wc);
  CreateWindowW(wc.lpszClassName, TITLE, WS_OVERLAPPEDWINDOW | WS_VISIBLE, 100, 100, 480, 360, NULL, NULL, instance, NULL);
  while (GetMessageW(&msg, NULL, 0, 0) > 0) { TranslateMessage(&msg); DispatchMessageW(&msg); }
  return (int)msg.wParam;
}
