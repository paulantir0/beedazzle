#include <stdio.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/prctl.h>
#endif
// Only this disposable test process opts in to tracing by its sibling helper.
__attribute__((noinline, visibility("default"))) int counter_value(void) { return 7; }
int main(void) {
#ifdef __linux__
    prctl(PR_SET_PTRACER, PR_SET_PTRACER_ANY, 0, 0, 0);
#endif
    setvbuf(stdout, NULL, _IONBF, 0);
    for (;;) { printf("%d\n", counter_value()); usleep(50000); }
}
