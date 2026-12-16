// Built as EasyAntiCheat_x64.dll and put beside the AntiCheat fixture, which loads it at start.
// It does nothing: only its name matters, since BeeDazzle refuses apps with an anti-cheat module.
#include <windows.h>

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID reserved) {
  (void)instance; (void)reason; (void)reserved;
  return TRUE;
}
