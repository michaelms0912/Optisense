import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const box = dialog.current!
    box.showModal()
    return () => box.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close?.()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close?.()
      }}
    >
      <div className="dialogContent">
        <div className="cardtitle">
          <h2>{title}</h2>
          {close && (
            <button className="icon" onClick={close} aria-label="Close">
              <X size={21} />
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  )
}
