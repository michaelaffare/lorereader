import type { ReactNode } from 'react'

interface SetupGuideModalProps {
  title: string
  open: boolean
  onClose: () => void
  children: ReactNode
}

export function SetupGuideModal({ title, open, onClose, children }: SetupGuideModalProps) {
  if (!open) {
    return null
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="max-h-[85vh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
        </div>
        <div className="space-y-3 text-sm text-slate-700">{children}</div>
      </div>
    </div>
  )
}
