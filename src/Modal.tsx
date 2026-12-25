import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({title, close, children}: {title:string; close:()=>void; children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dlg = ref.current!
    dlg.showModal()
    return () => dlg.close()
  }, [])
  return <dialog ref={ref} onCancel={e => {e.preventDefault(); close()}} aria-label={title}
    onClick={e=>{if(e.target === ref.current) close()}}>
    <div className="dialog-body">
      <div className="dialog-head"><h2>{title}</h2>
        <button aria-label="关闭" className="icon" onClick={close}><X/></button>
      </div>{children}
    </div>
  </dialog>
}
