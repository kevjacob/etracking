import { useCallback, useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useRealtimeTable } from '../hooks/useRealtimeTable'
import { isSupabaseConfigured } from '../supabaseClient'
import { formatDate } from '../utils/dateFormat'
import RefreshListButton from '../components/RefreshListButton'
import {
  fetchOnDemandDeliveries,
  insertOnDemandDelivery,
  updateOnDemandDelivery,
  ON_DEMAND_SLOTS,
  ON_DEMAND_STATUSES,
  ON_DEMAND_VEHICLES,
  availableVehiclesForDate,
  bookedVehiclesForDate,
  isDateFullyBooked,
  knownVehicle,
} from '../api/onDemandDeliveries'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function todayDateStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dateKey(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function emptyForm(date) {
  return {
    customerName: '',
    dropoffAddress: '',
    requestedDate: date || todayDateStr(),
    requestedSlot: 'Morning',
    vehicle: '',
    dmrDsrName: '',
    remark: '',
  }
}

function vehicleName(job) {
  return knownVehicle(job.vehicle) || knownVehicle(job.pickupAddress)
}

function buildMonthCells(year, monthIndex, jobs) {
  const first = new Date(year, monthIndex, 1)
  const startOffset = (first.getDay() + 6) % 7
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const today = todayDateStr()
  const cells = []
  for (let i = 0; i < startOffset; i += 1) cells.push(null)
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = dateKey(year, monthIndex, day)
    const vehicles = bookedVehiclesForDate(jobs, key)
    cells.push({
      dateKey: key,
      day,
      isToday: key === today,
      vehicles,
      full: vehicles.length >= 4,
    })
  }
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

export default function OnDemandDeliveryPage() {
  const { user } = useAuth()
  const now = new Date()
  const [jobs, setJobs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(() => emptyForm())
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState(null)
  const [detailSaving, setDetailSaving] = useState(false)
  const [detailError, setDetailError] = useState('')

  const loadJobs = useCallback(async () => {
    setError('')
    try {
      const rows = await fetchOnDemandDeliveries()
      setJobs(Array.isArray(rows) ? rows : [])
    } catch (e) {
      setError(e.message || 'Could not load on-demand deliveries.')
      setJobs([])
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    loadJobs().finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [loadJobs])

  useRealtimeTable('on_demand_deliveries', setJobs, isSupabaseConfigured())

  const cells = useMemo(() => buildMonthCells(year, month, jobs), [year, month, jobs])
  const available = availableVehiclesForDate(jobs, form.requestedDate)
  const full = isDateFullyBooked(jobs, form.requestedDate)

  const shiftMonth = (delta) => {
    const next = new Date(year, month + delta, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth())
  }

  const openCreate = (date) => {
    if (isDateFullyBooked(jobs, date)) {
      window.alert('Lorry fully booked on that day.')
      return
    }
    setForm(emptyForm(date))
    setFormError('')
    setFormOpen(true)
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    setFormError('')
    if (full) {
      setFormError('Lorry fully booked on that day.')
      return
    }
    if (!form.customerName.trim()) {
      setFormError('Enter the customer name.')
      return
    }
    if (!form.dropoffAddress.trim()) {
      setFormError('Enter the delivery location.')
      return
    }
    if (!form.vehicle) {
      setFormError('Choose a vehicle.')
      return
    }
    if (!form.dmrDsrName.trim()) {
      setFormError('Enter the DMR/DSR name.')
      return
    }
    setSaving(true)
    try {
      const created = await insertOnDemandDelivery({
        ...form,
        createdBy: user?.name || user?.username || 'website',
      })
      setJobs((prev) => (prev.some((r) => r.id === created.id) ? prev : [created, ...prev]))
      setFormOpen(false)
    } catch (err) {
      setFormError(err.message || 'Could not create request.')
    } finally {
      setSaving(false)
    }
  }

  const patchJob = async (id, next) => {
    setDetailSaving(true)
    setDetailError('')
    try {
      const updated = await updateOnDemandDelivery(id, next)
      setJobs((prev) => prev.map((r) => (r.id === id ? updated : r)))
      setDetail(updated)
    } catch (err) {
      setDetailError(err.message || 'Could not update job.')
    } finally {
      setDetailSaving(false)
    }
  }

  const jobForVehicle = (date, vehicle) =>
    jobs.find((j) => j.status !== 'Cancelled' && String(j.requestedDate || '').slice(0, 10) === date && vehicleName(j) === vehicle)

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">On-Demand Delivery</h1>
          <p className="text-sm text-slate-500 mt-1">
            Double click a date to book. Green = spare lorry, red = full.
          </p>
        </div>
        <RefreshListButton onRefresh={loadJobs} loading={loading} label="Refresh on-demand list" />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3 whitespace-pre-wrap">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-4 py-3">
        <button type="button" onClick={() => shiftMonth(-1)} className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50">
          ‹
        </button>
        <h2 className="text-lg font-semibold text-slate-800">{MONTHS[month]} {year}</h2>
        <button type="button" onClick={() => shiftMonth(1)} className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50">
          ›
        </button>
      </div>

      <div className="bg-white rounded-lg shadow border border-slate-200 overflow-hidden">
        {loading ? (
          <p className="px-5 py-8 text-slate-500 text-sm">Loading calendar…</p>
        ) : (
          <div className="grid grid-cols-7">
            {WEEKDAYS.map((d) => (
              <div key={d} className="text-center text-xs font-semibold text-slate-500 py-2">{d}</div>
            ))}
            {cells.map((cell, idx) => {
              if (!cell) return <div key={`e-${idx}`} className="min-h-[110px] border-t border-slate-100" />
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onDoubleClick={() => openCreate(cell.dateKey)}
                  className={`min-h-[110px] border-t border-l border-slate-200 p-1.5 text-left align-top ${
                    cell.full ? 'bg-red-100' : 'bg-green-100'
                  } ${cell.isToday ? 'ring-2 ring-inset ring-teal-600' : ''}`}
                >
                  <div className="text-xs font-bold text-slate-800 mb-1">{cell.day}</div>
                  {cell.vehicles.map((vehicle) => {
                    const job = jobForVehicle(cell.dateKey, vehicle)
                    return (
                      <div
                        key={vehicle}
                        role="presentation"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (job) {
                            setDetailError('')
                            setDetail(job)
                          }
                        }}
                        className="text-[11px] leading-4 font-semibold text-teal-900 bg-white/70 rounded px-1 mb-0.5 truncate"
                        title={vehicle}
                      >
                        {vehicle}
                      </div>
                    )
                  })}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-slate-800">New request</h2>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1 rounded hover:bg-slate-100 text-slate-500" aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <p className="text-sm text-slate-500 mb-4">Date: {formatDate(form.requestedDate)}</p>
            {full ? (
              <p className="text-sm font-semibold text-red-700">Lorry fully booked on that day.</p>
            ) : (
              <div className="space-y-3">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Customer Name</span>
                  <input
                    value={form.customerName}
                    onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Delivery Location</span>
                  <input
                    value={form.dropoffAddress}
                    onChange={(e) => setForm((f) => ({ ...f, dropoffAddress: e.target.value }))}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Time Slot</span>
                  <select
                    value={form.requestedSlot}
                    onChange={(e) => setForm((f) => ({ ...f, requestedSlot: e.target.value }))}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                  >
                    {ON_DEMAND_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Choose your vehicle</span>
                  <select
                    value={form.vehicle}
                    onChange={(e) => setForm((f) => ({ ...f, vehicle: e.target.value }))}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                  >
                    <option value="">Select lorry</option>
                    {available.map((item) => (
                      <option key={item.id} value={item.id}>{item.label}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">DMR/DSR Name</span>
                  <input
                    value={form.dmrDsrName}
                    onChange={(e) => setForm((f) => ({ ...f, dmrDsrName: e.target.value }))}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                    placeholder="Type their name"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Remark</span>
                  <textarea
                    value={form.remark}
                    onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))}
                    rows={3}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                  />
                </label>
              </div>
            )}
            {formError && <p className="mt-3 text-sm text-red-600">{formError}</p>}
            <div className="flex justify-end gap-2 mt-6">
              <button type="button" onClick={() => setFormOpen(false)} className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50">
                Cancel
              </button>
              {!full && (
                <button type="submit" disabled={saving} className="px-4 py-2 bg-teal-700 text-white rounded-lg hover:bg-teal-600 disabled:opacity-50">
                  {saving ? 'Saving…' : 'Create Request'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setDetail(null)}>
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="font-mono text-sm font-semibold text-teal-800">{detail.jobNo}</p>
                <h2 className="text-lg font-semibold text-slate-800">{detail.customerName || 'On-demand job'}</h2>
                <p className="text-sm text-slate-500">
                  {detail.requestedDate ? formatDate(detail.requestedDate) : '–'}
                  {detail.requestedSlot ? ` · ${detail.requestedSlot}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="p-1 rounded hover:bg-slate-100 text-slate-500" aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <dl className="space-y-2 text-sm mb-4">
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-400">Vehicle</dt>
                <dd className="text-slate-800">{ON_DEMAND_VEHICLES.find((v) => v.id === vehicleName(detail))?.label || vehicleName(detail) || '–'}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-400">Delivery Location</dt>
                <dd className="text-slate-800">{detail.dropoffAddress || '–'}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-400">DMR/DSR Name</dt>
                <dd className="text-slate-800">{detail.dmrDsrName || '–'}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-400">Remark</dt>
                <dd className="text-slate-800">{detail.remark || '–'}</dd>
              </div>
            </dl>
            <p className="text-sm font-semibold text-slate-700 mb-2">Status</p>
            <div className="flex flex-wrap gap-2">
              {ON_DEMAND_STATUSES.map((status) => (
                <button
                  key={status}
                  type="button"
                  disabled={detailSaving}
                  onClick={() => patchJob(detail.id, { status })}
                  className={`px-3 py-1.5 rounded-full text-sm font-medium border ${
                    detail.status === status
                      ? 'bg-blue-900 text-white border-blue-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
            {detailError && <p className="mt-3 text-sm text-red-600">{detailError}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
