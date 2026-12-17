/**
 * On-Demand Delivery jobs. Shared table with the mobile app.
 */
import { supabase, isSupabaseConfigured } from '../supabaseClient'
import { toSnakeCase, fromSnakeCase } from '../lib/dbMappers'
import { fetchAllRows } from '../lib/fetchAllRows'

const STORAGE_KEY = 'etracking_on_demand_deliveries'

export const ON_DEMAND_STATUSES = ['Requested', 'Accepted', 'Assigned', 'In Progress', 'Delivered', 'Cancelled']
export const ON_DEMAND_MAX_VEHICLES_PER_DAY = 4
export const ON_DEMAND_MAX_PALLETS = 8
export const WEEKDAY_VEHICLES = [
  { id: 'Lorry Tai Say A', label: 'Lorry Tai Say A - 8 pallet' },
  { id: 'Lorry Tai Say B', label: 'Lorry Tai Say B - 8 pallet' },
  { id: 'Lorry Alvin A', label: 'Lorry Alvin A - 8 pallet' },
  { id: 'Lorry Alvin B', label: 'Lorry Alvin B - 8 pallet' },
]
export const SUNDAY_VEHICLES = [
  { id: 'Lorry Tai Say A', label: 'Lorry Tai Say A - 8 pallet' },
  { id: 'Lorry Tai Say B', label: 'Lorry Tai Say B - 8 pallet' },
  { id: 'Tai Say Lorry C', label: 'Tai Say Lorry C - 6 pallet' },
  { id: 'Tai Say Lorry D', label: 'Tai Say Lorry D - 6 pallet' },
]
export const ON_DEMAND_VEHICLES = [
  ...WEEKDAY_VEHICLES,
  { id: 'Tai Say Lorry C', label: 'Tai Say Lorry C - 6 pallet' },
  { id: 'Tai Say Lorry D', label: 'Tai Say Lorry D - 6 pallet' },
]

export function isSunday(dateKey) {
  if (!dateKey) return false
  const d = new Date(`${String(dateKey).slice(0, 10)}T00:00:00`)
  return !Number.isNaN(d.getTime()) && d.getDay() === 0
}

export function vehiclesForDate(dateKey) {
  return isSunday(dateKey) ? SUNDAY_VEHICLES : WEEKDAY_VEHICLES
}

export function knownVehicle(value) {
  const v = String(value || '').trim()
  if (!v) return ''
  const match = ON_DEMAND_VEHICLES.find((item) => item.id === v || item.label === v || v.startsWith(item.id))
  return match?.id || ''
}

export function bookedVehiclesForDate(jobs, dateKey) {
  const seen = new Set()
  for (const job of jobs || []) {
    if (job.status === 'Cancelled') continue
    const key = String(job.requestedDate || '').slice(0, 10)
    if (key !== dateKey) continue
    const vehicle = knownVehicle(job.vehicle) || knownVehicle(job.pickupAddress)
    if (vehicle) seen.add(vehicle)
  }
  return vehiclesForDate(dateKey).map((v) => v.id).filter((id) => seen.has(id))
}

export function availableVehiclesForDate(jobs, dateKey) {
  const booked = new Set(bookedVehiclesForDate(jobs, dateKey))
  return vehiclesForDate(dateKey).filter((v) => !booked.has(v.id))
}

export function isDateFullyBooked(jobs, dateKey) {
  return bookedVehiclesForDate(jobs, dateKey).length >= ON_DEMAND_MAX_VEHICLES_PER_DAY
}

export function jobsForDate(jobs, dateKey) {
  return (jobs || []).filter(
    (job) => job.status !== 'Cancelled' && String(job.requestedDate || '').slice(0, 10) === dateKey
  )
}

function addDays(dateKey, n) {
  const d = new Date(`${String(dateKey).slice(0, 10)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return ''
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function isVehicleFreeOnDate(jobs, dateKey, vehicle, exceptJobId) {
  const v = knownVehicle(vehicle)
  if (!dateKey || !v) return false
  if (!vehiclesForDate(dateKey).some((item) => item.id === v)) return false
  const others = (jobs || []).filter((job) => job.id !== exceptJobId)
  if (bookedVehiclesForDate(others, dateKey).includes(v)) return false
  if (isDateFullyBooked(others, dateKey)) return false
  return true
}

/** Upcoming dates where this lorry is free (skips the job's current date). */
export function nextFreeDatesForVehicle(jobs, vehicle, exceptJobId, currentDate, limit = 21) {
  const start = todayDateStr()
  const current = String(currentDate || '').slice(0, 10)
  const dates = []
  for (let i = 0; i <= 120 && dates.length < limit; i += 1) {
    const key = addDays(start, i)
    if (!key || key === current) continue
    if (isVehicleFreeOnDate(jobs, key, vehicle, exceptJobId)) dates.push(key)
  }
  return dates
}

export function parsePalletInput(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return { value: null, error: null }
  if (!/^\d+$/.test(trimmed)) return { value: null, error: 'Enter a number from 1 to 8.' }
  const n = Number(trimmed)
  if (n < 1) return { value: null, error: 'Enter a number from 1 to 8.' }
  if (n > ON_DEMAND_MAX_PALLETS) return { value: null, error: 'Maximum 8 pallet only.' }
  return { value: n, error: null }
}

function generateId() {
  return 'local_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11)
}

export function generateJobNo() {
  const d = new Date()
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const tail = String(d.getTime()).slice(-4)
  return `OD-${ymd}-${tail}`
}

function todayDateStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const data = JSON.parse(raw)
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function saveLocal(rows) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch (e) {
    console.error('Failed to save on-demand deliveries:', e)
  }
}

function missingTableHint(error) {
  const msg = error?.message || String(error || '')
  if (/could not find the table|relation.*does not exist|schema cache/i.test(msg)) {
    return `${msg}\n\nRun supabase/remote-on-demand-deliveries.sql in the Supabase SQL Editor, then refresh.`
  }
  return msg
}

export async function fetchOnDemandDeliveries() {
  if (isSupabaseConfigured()) {
    try {
      const data = await fetchAllRows(() =>
        supabase.from('on_demand_deliveries').select('*').order('created_at', { ascending: false })
      )
      return data.map(fromSnakeCase)
    } catch (e) {
      throw new Error(missingTableHint(e))
    }
  }
  return loadLocal()
}

export async function insertOnDemandDelivery(row) {
  const vehicle = knownVehicle(row.vehicle)
  const payload = {
    jobNo: row.jobNo || generateJobNo(),
    customerName: row.customerName || '',
    contactPhone: row.contactPhone || '',
    pickupAddress: vehicle || row.pickupAddress || '',
    dropoffAddress: row.dropoffAddress || '',
    requestedDate: row.requestedDate || todayDateStr(),
    requestedSlot: row.estimatedPallets != null ? String(row.estimatedPallets) : row.requestedSlot || '',
    estimatedPallets: row.estimatedPallets != null ? Number(row.estimatedPallets) : null,
    status: row.status || 'Requested',
    statusUpdatedAt: new Date().toISOString(),
    assignedDriverId: row.assignedDriverId || null,
    vehicle,
    dmrDsrName: row.dmrDsrName || '',
    remark: row.remark || '',
    createdBy: row.createdBy || 'website',
    updatedAt: new Date().toISOString(),
  }
  if (isSupabaseConfigured()) {
    const existing = await fetchOnDemandDeliveries()
    const dateKey = String(payload.requestedDate || '').slice(0, 10)
    if (payload.estimatedPallets != null && (payload.estimatedPallets < 1 || payload.estimatedPallets > ON_DEMAND_MAX_PALLETS)) {
      throw new Error('Maximum 8 pallet only.')
    }
    if (vehicle && !vehiclesForDate(dateKey).some((v) => v.id === vehicle)) {
      throw new Error('That vehicle is not available on the selected date.')
    }
    if (isDateFullyBooked(existing, dateKey)) {
      throw new Error('Lorry fully booked on that day.')
    }
    if (vehicle && bookedVehiclesForDate(existing, dateKey).includes(vehicle)) {
      throw new Error(`${vehicle} is already booked on that day.`)
    }
    const { data, error } = await supabase
      .from('on_demand_deliveries')
      .insert(toSnakeCase(payload))
      .select('*')
      .single()
    if (error) {
      if (/vehicle|dmr_dsr_name|estimated_pallets|schema cache/i.test(error.message || '')) {
        const fallback = { ...payload }
        delete fallback.vehicle
        delete fallback.dmrDsrName
        delete fallback.estimatedPallets
        const retry = await supabase
          .from('on_demand_deliveries')
          .insert(toSnakeCase(fallback))
          .select('*')
          .single()
        if (retry.error) throw new Error(missingTableHint(retry.error))
        return fromSnakeCase(retry.data)
      }
      throw new Error(missingTableHint(error))
    }
    return fromSnakeCase(data)
  }
  const rows = loadLocal()
  const newRow = { ...payload, id: generateId(), createdAt: new Date().toISOString() }
  rows.unshift(newRow)
  saveLocal(rows)
  return newRow
}

export async function updateOnDemandDelivery(id, row) {
  const patch = {
    ...row,
    updatedAt: new Date().toISOString(),
  }
  if (Object.prototype.hasOwnProperty.call(row, 'assignedDriverId')) {
    patch.assignedDriverId = row.assignedDriverId || null
    if (row.assignedDriverId && !row.status) {
      patch.status = 'Assigned'
    }
  }
  if (patch.status) patch.statusUpdatedAt = new Date().toISOString()
  if (Object.prototype.hasOwnProperty.call(row, 'requestedDate')) {
    const existing = isSupabaseConfigured() ? await fetchOnDemandDeliveries() : loadLocal()
    const current = existing.find((job) => job.id === id)
    const dateKey = String(row.requestedDate || '').slice(0, 10)
    const vehicle = knownVehicle(row.vehicle) || knownVehicle(current?.vehicle) || knownVehicle(current?.pickupAddress)
    if (!dateKey) throw new Error('Choose a date.')
    if (dateKey === String(current?.requestedDate || '').slice(0, 10)) {
      throw new Error('Choose a different date.')
    }
    if (!isVehicleFreeOnDate(existing, dateKey, vehicle, id)) {
      throw new Error('That date is not available, or that lorry is already taken.')
    }
    patch.requestedDate = dateKey
  }
  if (isSupabaseConfigured()) {
    const { data, error } = await supabase
      .from('on_demand_deliveries')
      .update(toSnakeCase(patch))
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw new Error(missingTableHint(error))
    return fromSnakeCase(data)
  }
  const rows = loadLocal()
  const index = rows.findIndex((r) => r.id === id)
  if (index === -1) return row
  const updated = { ...rows[index], ...patch, id }
  rows[index] = updated
  saveLocal(rows)
  return updated
}

export async function deleteOnDemandDelivery(id) {
  if (isSupabaseConfigured()) {
    const { error } = await supabase.from('on_demand_deliveries').delete().eq('id', id)
    if (error) throw new Error(missingTableHint(error))
    return
  }
  saveLocal(loadLocal().filter((r) => r.id !== id))
}
