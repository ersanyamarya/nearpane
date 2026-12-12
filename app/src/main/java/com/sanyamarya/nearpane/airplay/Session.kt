package com.sanyamarya.nearpane.airplay

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Process-wide state shared by the service and the receiver (writers, through [dispatch]) and the UI
 * (reader). All changes go through the pure [reduce], so [state] is always consistent.
 */
object Session {
    private val _facts = MutableStateFlow(Facts())
    val facts: StateFlow<Facts> = _facts.asStateFlow()

    fun dispatch(event: Event) = _facts.update { reduce(it, event) }

    /** True while MainActivity is on screen. */
    @Volatile var visible = false
}
