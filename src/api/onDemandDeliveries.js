/**
 * On-Demand Delivery jobs. Shared table with the mobile app.
 */
import { supabase, isSupabaseConfigured } from '../supabaseClient'
import { toSnakeCase, fromSnakeCase } from '../lib/dbMappers'
import { fetchAllRows } from '../lib/fetchAllRows'

const STORAGE_KEY = 'etracking_on_demand_deliveries'

export const ON_DEMAND_STATUSES = ['Requested', 'Assigned', 'In Progress', 'Delivered', 'Cancelled']
export const ON_DEMAND_SLOTS = ['Morning', 'Afternoon']
export const ON_DEMAND_MAX_VEHICLES_PER_DAY = 4
export const ON_DEMAND_VEHICLES = [
  { id: 'Lorry Tai Say A', label: 'Lorry Tai Say A - 8 pallet' },
  { id: 'Lorry Tai Say B', label: 'Lorry Tai Say B - 8 pallet' },
  { id: 'Lorry Alvin A', label: 'Lorry Alvin A - 8 pallet' },
  { id: 'Lorry Alvin B', label: 'Lorry Alvin B - 8 pallet' },
]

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
  return ON_DEMAND_VEHICLES.map((v) => v.id).filter((id) => seen.has(id))
}

export function availableVehiclesForDate(jobs, dateKey) {
  const booked = new Set(bookedVehiclesForDate(jobs, dateKey))
  return ON_DEMAND_VEHICLES.filter((v) => !booked.has(v.id))
}

export function isDateFullyBooked(jobs, dateKey) {
  return bookedVehiclesForDate(jobs, dateKey).length >= ON_DEMAND_MAX_VEHICLES_PER_DAY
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
    requestedSlot: row.requestedSlot || '',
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
      if (/vehicle|dmr_dsr_name|schema cache/i.test(error.message || '')) {
        const fallback = { ...payload }
        delete fallback.vehicle
        delete fallback.dmrDsrName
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
