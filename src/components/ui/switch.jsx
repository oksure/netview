import {cn} from '../../lib/utils'

// Native checkbox with switch visuals (keeps checkbox semantics the tests and assistive tech rely on).
export function Switch({className, label, ...props}) {
  return <label className={cn('inline-flex cursor-pointer select-none items-center gap-2 text-[13px] font-medium text-ink-2 has-disabled:cursor-not-allowed has-disabled:opacity-60', className)}>
    <span className="relative inline-flex h-[18px] w-8 shrink-0 items-center">
      <input type="checkbox" className="peer absolute inset-0 z-10 m-0 cursor-[inherit] opacity-0" {...props}/>
      <span aria-hidden="true" className="absolute inset-0 rounded-full border border-transparent bg-input transition-colors peer-checked:bg-primary peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/40"/>
      <span aria-hidden="true" className="relative ml-[2px] size-3.5 rounded-full bg-background shadow-sm transition-transform peer-checked:translate-x-3.5"/>
    </span>
    {label}
  </label>
}
