package com.app.focus.blocker

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import java.util.Calendar

/**
 * Exact foreground usage calculator using Android UsageEvents API.
 * Calculates true local-midnight-to-now foreground duration including any
 * currently active foreground session.
 */
object UsageTimeCalculator {

    fun getStartOfTodayMillis(): Long {
        return Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
    }

    /**
     * Returns map of packageName -> total foreground milliseconds today (since local 00:00:00).
     */
    fun getAllTodayUsageMs(context: Context): Map<String, Long> {
        val usageStatsManager =
            context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
                ?: return emptyMap()

        val startOfDay = getStartOfTodayMillis()
        val now = System.currentTimeMillis()
        val totals = mutableMapOf<String, Long>()
        val activeResumeTime = mutableMapOf<String, Long>()

        try {
            val events = usageStatsManager.queryEvents(startOfDay, now)
            val event = UsageEvents.Event()

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                val ts = event.timeStamp

                when (event.eventType) {
                    UsageEvents.Event.ACTIVITY_RESUMED,
                    UsageEvents.Event.MOVE_TO_FOREGROUND -> {
                        if (!activeResumeTime.containsKey(pkg)) {
                            activeResumeTime[pkg] = ts
                        }
                    }
                    UsageEvents.Event.ACTIVITY_PAUSED,
                    UsageEvents.Event.MOVE_TO_BACKGROUND,
                    UsageEvents.Event.ACTIVITY_STOPPED -> {
                        val resumedAt = activeResumeTime.remove(pkg)
                        if (resumedAt != null && ts > resumedAt) {
                            totals[pkg] = (totals[pkg] ?: 0L) + (ts - resumedAt)
                        }
                    }
                }
            }

            // Include any app currently open in the foreground right now
            for ((pkg, resumedAt) in activeResumeTime) {
                if (now > resumedAt) {
                    totals[pkg] = (totals[pkg] ?: 0L) + (now - resumedAt)
                }
            }
        } catch (_: Exception) {
            // Fallback to aggregated stats if queryEvents fails
            try {
                val stats = usageStatsManager.queryAndAggregateUsageStats(startOfDay, now)
                stats?.forEach { (pkg, usage) ->
                    if (usage.totalTimeInForeground > 0) {
                        totals[pkg] = usage.totalTimeInForeground
                    }
                }
            } catch (_: Exception) {}
        }

        return totals
    }

    /**
     * Returns exact foreground milliseconds today for a single package.
     */
    fun getPackageTodayUsageMs(context: Context, targetPackage: String): Long {
        val all = getAllTodayUsageMs(context)
        return all[targetPackage] ?: 0L
    }
}
