import assert from 'node:assert/strict'
import test from 'node:test'
import { formatTime, isIsoDate, parseStartTime, validateTasks } from './validation.ts'

test('accepts a valid scheduled task and applies defaults', () => {
  const result = validateTasks([{ title: '  CDC revision  ', date: '2026-08-10', start_time: '10:00' }])
  assert.deepEqual(result.tasks, [{ title: 'CDC revision', date: '2026-08-10', start_time: '10:00', duration_minutes: 30, notes: '' }])
})

test('accepts a valid multi-task batch', () => {
  const result = validateTasks([
    { title: 'CDC revision', date: '2026-08-10', start_time: '10:00', duration_minutes: 60 },
    { title: 'Lunch', date: '2026-08-10', start_time: '13:30', notes: 'At home' },
  ])
  assert.equal(result.tasks?.length, 2)
})

test('accepts the requested Asia/Kolkata schedule as one batch', () => {
  const result = validateTasks([
    { title: 'CDC and FIFO', date: '2026-08-12', start_time: '13:55', duration_minutes: 5 },
    { title: 'Pipelining', date: '2026-08-12', start_time: '15:00', duration_minutes: 120 },
    { title: 'Analog', date: '2026-08-12', start_time: '17:30', duration_minutes: 120 },
    { title: 'Aptitude', date: '2026-08-12', start_time: '21:00', duration_minutes: 90 },
  ])

  assert.deepEqual(result.tasks?.map(({ title, start_time, duration_minutes }) => ({ title, start_time, duration_minutes })), [
    { title: 'CDC and FIFO', start_time: '13:55', duration_minutes: 5 },
    { title: 'Pipelining', start_time: '15:00', duration_minutes: 120 },
    { title: 'Analog', start_time: '17:30', duration_minutes: 120 },
    { title: 'Aptitude', start_time: '21:00', duration_minutes: 90 },
  ])
})

test('rejects impossible dates, loose time strings, and out-of-range durations', () => {
  assert.match(validateTasks([{ title: 'Bad date', date: '2026-02-30', start_time: '10:00' }]).error ?? '', /real date/)
  assert.match(validateTasks([{ title: 'Bad time', date: '2026-08-10', start_time: '10am' }]).error ?? '', /24-hour/)
  assert.match(validateTasks([{ title: 'Too long', date: '2026-08-10', start_time: '10:00', duration_minutes: 241 }]).error ?? '', /5 to 240/)
})

test('date and time helpers preserve planner storage semantics', () => {
  assert.equal(isIsoDate('2028-02-29'), true)
  assert.equal(isIsoDate('2027-02-29'), false)
  assert.equal(parseStartTime('23:59'), 1439)
  assert.equal(formatTime(600), '10:00')
})
