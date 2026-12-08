import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

export interface ConfirmOptions {
  title: string
  message?: string
  confirmLabel: string
  tone?: 'primary' | 'danger'
  /** Bila diisi, dialog meminta isian teks (mis. alasan penolakan). */
  input?: { label: string; placeholder?: string; required?: boolean }
}

export interface ConfirmResult {
  ok: boolean
  value: string
}

type Pending = ConfirmOptions & { resolve: (r: ConfirmResult) => void }

const ConfirmContext = createContext<(opts: ConfirmOptions) => Promise<ConfirmResult>>(async () => ({ ok: false, value: '' }))

/** Dialog konfirmasi aplikasi — pengganti window.confirm/prompt agar konsisten dengan desain dan dapat diuji. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null)
  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<ConfirmResult>((resolve) => setPending({ ...opts, resolve })),
    [],
  )
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <ConfirmModal
          key={pending.title + pending.confirmLabel}
          options={pending}
          onClose={(result) => {
            pending.resolve(result)
            setPending(null)
          }}
        />
      )}
    </ConfirmContext.Provider>
  )
}

function ConfirmModal({ options, onClose }: { options: ConfirmOptions; onClose: (r: ConfirmResult) => void }) {
  const [value, setValue] = useState('')
  const confirmRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const blocked = !!options.input?.required && !value.trim()

  useEffect(() => {
    ;(options.input ? inputRef.current : confirmRef.current)?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose({ ok: false, value: '' })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [options.input, onClose])

  return (
    <div className="dialog-backdrop" role="presentation" onClick={() => onClose({ ok: false, value: '' })}>
      <form
        className="dialog stack"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        style={{ width: 'min(440px, 100vw)' }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (!blocked) onClose({ ok: true, value: value.trim() })
        }}
      >
        <h2 id="confirm-title" className="t-h2">
          {options.title}
        </h2>
        {options.message && <p className="t-body-m">{options.message}</p>}
        {options.input && (
          <div className="field">
            <label htmlFor="confirm-input">{options.input.label}</label>
            <input
              id="confirm-input"
              ref={inputRef}
              className="input"
              value={value}
              maxLength={500}
              placeholder={options.input.placeholder}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn--ghost" onClick={() => onClose({ ok: false, value: '' })}>
            Batal
          </button>
          <button ref={confirmRef} type="submit" className={`btn ${options.tone === 'danger' ? 'btn--danger' : 'btn--primary'}`} disabled={blocked}>
            {options.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}

export function useConfirm() {
  return useContext(ConfirmContext)
}
