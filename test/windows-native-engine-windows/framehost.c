// Stands in for ApplicationFrameHost in the engine's Windows test, where no UWP app is installed:
//   framehost frame          opens a red top-level window of class ApplicationFrameWindow and prints
//                            its handle
//   framehost child <hwnd>   puts a green window of class Windows.UI.Core.CoreWindow inside that
//                            frame, from this other process: how a UWP app's window sits in its frame
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static LRESULT CALLBACK proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == WM_DESTROY) { PostQuitMessage(0); return 0; }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

int main(int argc, char **argv) {
  int frame = argc > 1 && strcmp(argv[1], "frame") == 0;
  WNDCLASSW wc = { 0 };
  MSG msg;
  HWND hwnd;
  if (!frame && argc < 3) return 2;
  wc.lpfnWndProc = proc;
  wc.hInstance = GetModuleHandleW(NULL);
  wc.lpszClassName = frame ? L"ApplicationFrameWindow" : L"Windows.UI.Core.CoreWindow";
  wc.hbrBackground = CreateSolidBrush(frame ? RGB(200, 30, 30) : RGB(30, 160, 60));
  RegisterClassW(&wc);
  if (frame) {
    hwnd = CreateWindowW(wc.lpszClassName, L"BeeDazzle Frame Test", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 80, 80, 420, 320, NULL, NULL, wc.hInstance, NULL);
    printf("%lld\n", (long long)(INT_PTR)hwnd);
    fflush(stdout);
  } else {
    HWND parent = (HWND)(INT_PTR)_strtoi64(argv[2], NULL, 10);
    RECT r;
    if (!IsWindow(parent)) return 4;
    GetClientRect(parent, &r);
    hwnd = CreateWindowW(wc.lpszClassName, L"", WS_CHILD | WS_VISIBLE, 0, 0, r.right, r.bottom, parent, NULL, wc.hInstance, NULL);
    if (!hwnd) {
      // Some sessions refuse a cross-process parent at creation: make it a top-level window, then move it in.
      hwnd = CreateWindowW(wc.lpszClassName, L"", WS_POPUP, 0, 0, r.right, r.bottom, NULL, NULL, wc.hInstance, NULL);
      if (hwnd) { SetWindowLongPtrW(hwnd, GWL_STYLE, WS_CHILD | WS_VISIBLE); if (!SetParent(hwnd, parent)) return 5; SetWindowPos(hwnd, NULL, 0, 0, r.right, r.bottom, SWP_NOZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW); }
    }
    fprintf(stderr, "child %lld in %lld (error %lu)\n", (long long)(INT_PTR)hwnd, (long long)(INT_PTR)parent, GetLastError());
  }
  if (!hwnd) return 3;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) { TranslateMessage(&msg); DispatchMessageW(&msg); }
  return 0;
}
