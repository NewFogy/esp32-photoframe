#pragma once

#include <stdbool.h>

// Two small guards for work that runs on several tasks at once (the button
// task, the rotation timer, the wake path, the HTTP server). Kept free of
// ESP-IDF headers so they are host-tested, including from several threads.
//
// Staging lock: exclusive. The .current.* files a rotation downloads into and
// a direct display upload writes into are one set of paths, so only one of
// them may use them at a time. Taking the lock fails at once, it never waits:
// the caller skips or answers "busy".
//
// In-flight count: how many operations are running that power must not be cut
// from under (an upload being written, a picture being fetched, a refresh).
// Auto-sleep and the sleep request wait until it is zero.

// Take the staging lock; false when someone holds it. A successful lock also
// counts as one operation in flight until it is released.
bool work_guard_try_lock_staging(void);
void work_guard_unlock_staging(void);

// Mark the start and end of an operation that sleep must wait for. Unbalanced
// ends are ignored, so the count never goes below zero.
void work_guard_begin(void);
void work_guard_end(void);

bool work_guard_busy(void);
int work_guard_in_flight(void);
