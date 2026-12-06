import {cn} from '../../lib/utils'

export const inputClass = 'h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none placeholder:text-faint focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50'

export function Input({className, type = 'text', ...props}) {
  return <input data-slot="input" type={type} className={cn(inputClass, className)} {...props}/>
}

export function Textarea({className, ...props}) {
  return <textarea data-slot="textarea" className={cn(inputClass, 'h-auto min-h-16 py-2 leading-relaxed', className)} {...props}/>
}
