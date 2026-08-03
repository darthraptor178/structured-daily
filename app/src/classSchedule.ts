import { db } from './db'
import type { Task } from './types'

type ClassSlot = {
  id: string
  date: string
  startMin: number
  durationMin: number
  title: string
  room: string
  color: string
}

const WEEK_START = '2026-08-03'

const COURSE_COLORS = {
  lecture: '#7A627B',
  tutorial: '#D09B47',
  practical: '#8B9D83',
} as const

function slot(
  id: string,
  date: string,
  startMin: number,
  durationMin: number,
  title: string,
  section: 'L1' | 'P2' | 'P3' | 'P6' | 'T1' | 'T2' | 'T4',
  room: string,
  kind: keyof typeof COURSE_COLORS,
): ClassSlot {
  return { id, date, startMin, durationMin, title: `${title} · ${section}`, room, color: COURSE_COLORS[kind] }
}

/** The timetable from the supplied week, represented as weekly recurring templates. */
export const CLASS_SCHEDULE: ClassSlot[] = [
  slot('mon-1000-dsp-l1', WEEK_START, 10 * 60, 60, 'DSP', 'L1', '1227', 'lecture'),
  slot('mon-1400-sapm-l1', WEEK_START, 14 * 60, 60, 'SAPM', 'L1', '6109', 'lecture'),
  slot('mon-1500-drm-l1', WEEK_START, 15 * 60, 60, 'DRM', 'L1', '6152', 'lecture'),
  slot('mon-1600-bav-l1', WEEK_START, 16 * 60, 60, 'BAV', 'L1', '6109', 'lecture'),
  slot('mon-1700-microwave-l1', WEEK_START, 17 * 60, 60, 'Microwave', 'L1', '1231', 'lecture'),

  slot('tue-0800-communication-systems-p6', '2026-08-04', 8 * 60, 120, 'Communication Systems', 'P6', '6118', 'practical'),
  slot('tue-1100-advd-l1', '2026-08-04', 11 * 60, 60, 'AdvD', 'L1', '1233', 'lecture'),
  slot('tue-1200-communication-systems-l1', '2026-08-04', 12 * 60, 60, 'Communication Systems', 'L1', '1201', 'lecture'),
  slot('tue-1400-dsp-p3', '2026-08-04', 14 * 60, 120, 'DSP', 'P3', '6116', 'practical'),

  slot('wed-0800-advd-t4', '2026-08-05', 8 * 60, 60, 'AdvD', 'T4', '1225', 'tutorial'),
  slot('wed-0900-communication-systems-t1', '2026-08-05', 9 * 60, 60, 'Communication Systems', 'T1', '1219', 'tutorial'),
  slot('wed-1000-dsp-l1', '2026-08-05', 10 * 60, 60, 'DSP', 'L1', '1227', 'lecture'),
  slot('wed-1400-sapm-l1', '2026-08-05', 14 * 60, 60, 'SAPM', 'L1', '6109', 'lecture'),
  slot('wed-1500-drm-l1', '2026-08-05', 15 * 60, 60, 'DRM', 'L1', '6152', 'lecture'),
  slot('wed-1600-bav-l1', '2026-08-05', 16 * 60, 60, 'BAV', 'L1', '6109', 'lecture'),
  slot('wed-1700-microwave-l1', '2026-08-05', 17 * 60, 60, 'Microwave', 'L1', '1231', 'lecture'),

  slot('thu-0800-dsp-t2', '2026-08-06', 8 * 60, 60, 'DSP', 'T2', '1204', 'tutorial'),
  slot('thu-1100-advd-l1', '2026-08-06', 11 * 60, 60, 'AdvD', 'L1', '1233', 'lecture'),
  slot('thu-1200-communication-systems-l1', '2026-08-06', 12 * 60, 60, 'Communication Systems', 'L1', '1201', 'lecture'),
  slot('thu-1400-microwave-t2', '2026-08-06', 14 * 60, 60, 'Microwave', 'T2', '1220', 'tutorial'),
  slot('thu-1600-dsp-l1', '2026-08-06', 16 * 60, 60, 'DSP', 'L1', '1227', 'lecture'),

  slot('fri-0800-microwave-p2', '2026-08-07', 8 * 60, 120, 'Microwave', 'P2', 'TBA', 'practical'),
  slot('fri-1100-advd-l1', '2026-08-07', 11 * 60, 60, 'AdvD', 'L1', '1233', 'lecture'),
  slot('fri-1200-communication-systems-l1', '2026-08-07', 12 * 60, 60, 'Communication Systems', 'L1', '1201', 'lecture'),
  slot('fri-1400-sapm-l1', '2026-08-07', 14 * 60, 60, 'SAPM', 'L1', '6109', 'lecture'),
  slot('fri-1500-drm-l1', '2026-08-07', 15 * 60, 60, 'DRM', 'L1', '6152', 'lecture'),
  slot('fri-1600-bav-l1', '2026-08-07', 16 * 60, 60, 'BAV', 'L1', '6109', 'lecture'),
  slot('fri-1700-microwave-l1', '2026-08-07', 17 * 60, 60, 'Microwave', 'L1', '1231', 'lecture'),
]

let ensurePromise: Promise<void> | undefined

/** Add the timetable once without overwriting existing tasks or edits. */
export function ensureClassSchedule() {
  if (ensurePromise) return ensurePromise
  ensurePromise = (async () => {
    const existing = await db.tasks.bulkGet(CLASS_SCHEDULE.map((entry) => `class:${entry.id}`))
    const missing = CLASS_SCHEDULE.filter((_entry, index) => !existing[index])
    if (!missing.length) return

    const tasks: Task[] = missing.map((entry) => ({
      id: `class:${entry.id}`,
      userId: 'me',
      title: entry.title,
      icon: '📚',
      color: entry.color,
      room: entry.room,
      date: entry.date,
      startMin: entry.startMin,
      durationMin: entry.durationMin,
      notes: 'Recurring class timetable',
      subtasks: [],
      done: false,
      createdAt: Date.now(),
      recurrence: { frequency: 'weekly', days: [new Date(`${entry.date}T12:00:00`).getDay()] },
    }))
    await db.tasks.bulkAdd(tasks)
  })()
  return ensurePromise
}
