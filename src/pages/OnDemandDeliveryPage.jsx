import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Trash2, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useRealtimeTable } from '../hooks/useRealtimeTable'
import { isSupabaseConfigured } from '../supabaseClient'
import { formatDate } from '../utils/dateFormat'
import RefreshListButton from '../components/RefreshListButton'
import {
  fetchOnDemandDeliveries,
  insertOnDemandDelivery,
  updateOnDemandDelivery,
  deleteOnDemandDelivery,
  ON_DEMAND_VEHICLES,
  availableVehiclesForDate,
  bookedVehiclesForDate,
  isDateFullyBooked,
  isVehicleFreeOnDate,
  jobsForDate,
  knownVehicle,
  nextFreeDatesForVehicle,
  parsePalletInput,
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
    estimatedPallets: '',
    vehicle: '',
    dmrDsrName: '',
    remark: '',
  }
}

function vehicleName(job) {
  return knownVehicle(job.vehicle) || knownVehicle(job.pickupAddress)
}

function palletValue(job) {
  if (job.estimatedPallets != null && job.estimatedPallets !== '') return job.estimatedPallets
  const n = Number(String(job.requestedSlot || '').replace(/[^\d]/g, ''))
  return Number.isFinite(n) && n > 0 ? n : '–'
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
    cells.push({
      dateKey: key,
      day,
      isToday: key === today,
      jobs: jobsForDate(jobs, key),
      full: bookedVehiclesForDate(jobs, key).length >= 4,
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
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [form, setForm] = useState(() => emptyForm())
  const [formError, setFormError] = useState('')
  const [palletError, setPalletError] = useState('')
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState(null)
  const [detailSaving, setDetailSaving] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [deferOpen, setDeferOpen] = useState(false)
  const [deferDate, setDeferDate] = useState('')
  const [deferError, setDeferError] = useState('')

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
  const palletParsed = parsePalletInput(form.estimatedPallets)

  const shiftMonth = (delta) => {
    const next = new Date(year, month + delta, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth())
  }

  const openCreate = (date) => {
    if (isDateFullyBooked(jobs, date)) return
    setForm(emptyForm(date))
    setFormError('')
    setPalletError('')
    setConfirmOpen(false)
    setFormOpen(true)
  }

  const validateForm = () => {
    setFormError('')
    setPalletError('')
    if (full) {
      setFormError('Lorry fully booked on that day.')
      return false
    }
    if (!form.customerName.trim()) {
      setFormError('Enter the customer name.')
      return false
    }
    if (!form.dropoffAddress.trim()) {
      setFormError('Enter the delivery location.')
      return false
    }
    if (palletParsed.error) {
      setPalletError(palletParsed.error)
      return false
    }
    if (palletParsed.value == null) {
      setPalletError('Choose estimate pallet (1 to 8).')
      return false
    }
    if (!form.vehicle) {
      setFormError('Choose a vehicle.')
      return false
    }
    if (!form.dmrDsrName.trim()) {
      setFormError('Enter the DMR/DSR name.')
      return false
    }
    return true
  }

  const handleCreateClick = (e) => {
    e.preventDefault()
    if (validateForm()) setConfirmOpen(true)
  }

  const confirmCreate = async () => {
    if (!validateForm() || palletParsed.value == null) return
    setSaving(true)
    try {
      const created = await insertOnDemandDelivery({
        ...form,
        estimatedPallets: palletParsed.value,
        createdBy: user?.name || user?.username || 'website',
      })
      setJobs((prev) => (prev.some((r) => r.id === created.id) ? prev : [created, ...prev]))
      setConfirmOpen(false)
      setFormOpen(false)
    } catch (err) {
      setConfirmOpen(false)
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
      return true
    } catch (err) {
      setDetailError(err.message || 'Could not update job.')
      return false
    } finally {
      setDetailSaving(false)
    }
  }

  const deferDates = useMemo(() => {
    if (!detail) return []
    return nextFreeDatesForVehicle(jobs, vehicleName(detail), detail.id, detail.requestedDate)
  }, [detail, jobs])

  const handleAccept = async () => {
    if (!detail) return
    await patchJob(detail.id, { status: 'Accepted' })
  }

  const openDefer = () => {
    setDeferError('')
    setDeferDate(deferDates[0] || '')
    setDeferOpen(true)
  }

  const confirmDefer = async () => {
    if (!detail) return
    setDeferError('')
    if (!deferDate) {
      setDeferError('Choose a date.')
      return
    }
    if (!isVehicleFreeOnDate(jobs, deferDate, vehicleName(detail), detail.id)) {
      setDeferError('That date is not available, or that lorry is already taken.')
      return
    }
    const ok = await patchJob(detail.id, { requestedDate: deferDate })
    if (ok) setDeferOpen(false)
  }

  const handleReject = async () => {
    if (!detail) return
    if (!window.confirm(`Reject and remove ${detail.customerName || 'this request'}?`)) return
    setDetailSaving(true)
    setDetailError('')
    try {
      await deleteOnDemandDelivery(detail.id)
      setJobs((prev) => prev.filter((r) => r.id !== detail.id))
      setDeferOpen(false)
      setDetail(null)
    } catch (err) {
      setDetailError(err.message || 'Could not reject request.')
    } finally {
      setDetailSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!detail) return
    if (!window.confirm(`Delete request for ${detail.customerName || detail.jobNo}?`)) return
    setDetailSaving(true)
    setDetailError('')
    try {
      await deleteOnDemandDelivery(detail.id)
      setJobs((prev) => prev.filter((r) => r.id !== detail.id))
      setDetail(null)
    } catch (err) {
      setDetailError(err.message || 'Could not delete request.')
    } finally {
      setDetailSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">On-Demand Delivery</h1>
          <p className="text-sm text-slate-500 mt-1">
            Click a date to add a new request.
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
                  onClick={() => {
                    if (!cell.full) openCreate(cell.dateKey)
                  }}
                  onDoubleClick={() => {
                    if (cell.full) window.alert('This slot is full.')
                  }}
                  className={`min-h-[110px] border-t border-l border-slate-200 p-1.5 text-left align-top bg-white ${
                    cell.isToday ? 'ring-2 ring-inset ring-teal-600' : ''
                  }`}
                >
                  <div className="text-xs font-bold text-slate-800 mb-1">{cell.day}</div>
                  <div
                    className={`min-h-[72px] rounded px-0.5 pt-0.5 ${
                      cell.full ? 'bg-slate-200' : ''
                    }`}
                  >
                    {cell.jobs.map((job) => (
                      <div
                        key={job.id}
                        role="presentation"
                        onClick={(e) => {
                          e.stopPropagation()
                          setDetailError('')
                          setDeferOpen(false)
                          setDetail(job)
                        }}
                        className={`flex items-center gap-0.5 text-[11px] leading-4 font-semibold rounded px-1 mb-0.5 ${
                          cell.full
                            ? 'text-slate-600 bg-slate-300'
                            : 'text-teal-900 bg-white/70'
                        }`}
                        title={job.customerName}
                      >
                        {job.status === 'Accepted' ? (
                          <Check size={12} className="shrink-0 text-green-600" strokeWidth={3} aria-label="Accepted" />
                        ) : null}
                        <span className="truncate">{job.customerName || 'Request'}</span>
                      </div>
                    ))}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleCreateClick}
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
                  <span className="block text-sm font-medium text-slate-700 mb-1">Estimate Pallet</span>
                  <select
                    value={form.estimatedPallets}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, estimatedPallets: e.target.value }))
                      setPalletError('')
                    }}
                    className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
                  >
                    <option value="">Choose 1 to 8</option>
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={String(n)}>{n}</option>
                    ))}
                  </select>
                </label>
                {palletError ? <p className="text-sm text-red-600">{palletError}</p> : null}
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
                  Create Request
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {confirmOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full p-6">
            <h2 className="text-lg font-semibold text-slate-800 mb-3">Confirm request</h2>
            <div className="space-y-2 text-sm text-slate-700">
              <p>Date: {formatDate(form.requestedDate)}</p>
              <p>Customer Name: {form.customerName}</p>
              <p>Delivery Location: {form.dropoffAddress}</p>
              <p>Estimate Pallet: {form.estimatedPallets}</p>
              <p className="text-red-600 font-semibold">
                If pallet is more than 8, remaining balance will deliver seperately on a different date.
              </p>
              <p className="text-red-600 font-semibold">
                Sunday request are contract-based, subject to driver availability.
              </p>
              <p>Vehicle: {ON_DEMAND_VEHICLES.find((v) => v.id === form.vehicle)?.label || form.vehicle}</p>
              <p>DMR/DSR Name: {form.dmrDsrName}</p>
              <p>Remark: {form.remark || '–'}</p>
            </div>
            <div className="flex justify-end gap-2 mt-6">
              <button type="button" onClick={() => setConfirmOpen(false)} className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50">
                Back
              </button>
              <button type="button" onClick={confirmCreate} disabled={saving} className="px-4 py-2 bg-teal-700 text-white rounded-lg hover:bg-teal-600 disabled:opacity-50">
                {saving ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setDetail(null)}>
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="font-mono text-sm font-semibold text-teal-800">{detail.jobNo}</p>
                <h2 className="text-lg font-semibold text-slate-800">{detail.customerName || 'On-demand job'}</h2>
                <p className="text-sm text-slate-500">{detail.requestedDate ? formatDate(detail.requestedDate) : '–'}</p>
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
                <dt className="text-xs font-semibold uppercase text-slate-400">Estimate Pallet</dt>
                <dd className="text-slate-800">{palletValue(detail)}</dd>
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
            <p className="text-sm font-semibold text-slate-700 mb-2">Decision</p>
            <div className="flex flex-wrap gap-2 mb-4">
              <button
                type="button"
                disabled={detailSaving}
                onClick={handleAccept}
                className={`px-4 py-2 rounded-lg text-sm font-medium ${
                  detail.status === 'Accepted'
                    ? 'bg-green-700 text-white'
                    : 'bg-green-600 text-white hover:bg-green-500'
                } disabled:opacity-50`}
              >
                Accept
              </button>
              <button
                type="button"
                disabled={detailSaving}
                onClick={openDefer}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-amber-500 text-white hover:bg-amber-400 disabled:opacity-50"
              >
                Defer
              </button>
              <button
                type="button"
                disabled={detailSaving}
                onClick={handleReject}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50"
              >
                Reject
              </button>
            </div>
            {user ? (
              <button
                type="button"
                onClick={handleDelete}
                disabled={detailSaving}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <Trash2 size={16} />
                Delete request
              </button>
            ) : null}
            {detailError && <p className="mt-3 text-sm text-red-600">{detailError}</p>}
            {detailSaving && <p className="mt-2 text-sm text-slate-500">Saving…</p>}
          </div>
        </div>
      )}

      {deferOpen && detail && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50" onClick={() => setDeferOpen(false)}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-slate-800 mb-1">Defer request</h2>
            <p className="text-sm text-slate-500 mb-4">
              Pick a different date that is open and where {ON_DEMAND_VEHICLES.find((v) => v.id === vehicleName(detail))?.label || vehicleName(detail) || 'this lorry'} is not taken.
            </p>
            {deferDates.length === 0 ? (
              <p className="text-sm text-red-600">No open dates found for this lorry in the next few months.</p>
            ) : (
              <div className="flex flex-wrap gap-2 mb-4 max-h-48 overflow-auto">
                {deferDates.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDeferDate(key)}
                    className={`px-3 py-1.5 rounded-lg text-sm border ${
                      deferDate === key
                        ? 'bg-blue-900 text-white border-blue-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {formatDate(key)}
                  </button>
                ))}
              </div>
            )}
            <label className="block mb-3">
              <span className="block text-sm font-medium text-slate-700 mb-1">Or choose a date</span>
              <input
                type="date"
                value={deferDate}
                onChange={(e) => setDeferDate(e.target.value)}
                className="w-full py-2 px-3 border border-slate-300 rounded focus:ring-2 focus:ring-blue-900"
              />
            </label>
            {deferError && <p className="text-sm text-red-600 mb-3">{deferError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeferOpen(false)} className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50">
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDefer}
                disabled={detailSaving || !deferDate}
                className="px-4 py-2 bg-amber-500 text-white rounded-lg hover:bg-amber-400 disabled:opacity-50"
              >
                {detailSaving ? 'Saving…' : 'Move date'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
