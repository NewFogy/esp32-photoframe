#include "work_guard.h"

#include <stdatomic.h>

static atomic_bool staging_held;
static atomic_int in_flight;

void work_guard_begin(void)
{
    atomic_fetch_add(&in_flight, 1);
}

void work_guard_end(void)
{
    int count = atomic_load(&in_flight);
    while (count > 0 && !atomic_compare_exchange_weak(&in_flight, &count, count - 1)) {
    }
}

bool work_guard_try_lock_staging(void)
{
    bool expected = false;
    if (!atomic_compare_exchange_strong(&staging_held, &expected, true)) {
        return false;
    }
    work_guard_begin();
    return true;
}

void work_guard_unlock_staging(void)
{
    // Only a release that really drops the lock ends the operation it began,
    // so a second unlock does not cancel somebody else's work
    if (atomic_exchange(&staging_held, false)) {
        work_guard_end();
    }
}

bool work_guard_busy(void)
{
    return atomic_load(&in_flight) > 0;
}

int work_guard_in_flight(void)
{
    return atomic_load(&in_flight);
}
