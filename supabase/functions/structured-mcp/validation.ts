export const DEFAULT_DURATION_MIN = 30
export const MAX_TASKS_PER_CALL = 25

export type ScheduledTaskInput = {
  title: string
  date: string
  start_time: string
  duration_minutes: number
  notes: string
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

export function parseStartTime(value: unknown): number | null {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return null
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

export function formatTime(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

export function validateTasks(value: unknown): { tasks?: ScheduledTaskInput[]; error?: string } {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_TASKS_PER_CALL) {
    return { error: `Provide between 1 and ${MAX_TASKS_PER_CALL} tasks.` }
  }

  const tasks: ScheduledTaskInput[] = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: `Task ${index + 1} must be an object.` }
    const input = item as Record<string, unknown>
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    const notes = input.notes === undefined ? '' : input.notes
    const duration = input.duration_minutes === undefined ? DEFAULT_DURATION_MIN : input.duration_minutes

    if (!title || title.length > 160) return { error: `Task ${index + 1} needs a title between 1 and 160 characters.` }
    if (!isIsoDate(input.date)) return { error: `Task ${index + 1} needs a real date in YYYY-MM-DD format.` }
    if (parseStartTime(input.start_time) === null) return { error: `Task ${index + 1} needs a 24-hour start_time in HH:MM format.` }
    if (!Number.isInteger(duration) || Number(duration) < 5 || Number(duration) > 240) {
      return { error: `Task ${index + 1} duration_minutes must be an integer from 5 to 240.` }
    }
    if (typeof notes !== 'string' || notes.length > 4000) return { error: `Task ${index + 1} notes must be at most 4000 characters.` }

    tasks.push({ title, date: input.date, start_time: input.start_time as string, duration_minutes: Number(duration), notes })
  }
  return { tasks }
}
