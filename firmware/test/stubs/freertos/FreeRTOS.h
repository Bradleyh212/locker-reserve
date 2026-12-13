#pragma once
#include <cassert>
using portMUX_TYPE = bool;
inline constexpr bool portMUX_INITIALIZER_UNLOCKED = false;
inline void portENTER_CRITICAL(bool* held) { assert(!*held); *held = true; }
inline void portEXIT_CRITICAL(bool* held) { assert(*held); *held = false; }
inline void portENTER_CRITICAL_ISR(bool* held) { portENTER_CRITICAL(held); }
inline void portEXIT_CRITICAL_ISR(bool* held) { portEXIT_CRITICAL(held); }
