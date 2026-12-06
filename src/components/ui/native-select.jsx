import {ChevronDown} from 'lucide-react'
import {cn} from '../../lib/utils'

// shadcn/ui NativeSelect: a real <select> (keeps combobox semantics) dressed like the Input.
export function NativeSelect({className, wrapperClassName, size = 'default', prefix, children, ...props}) {
  return <div data-slot="native-select-wrapper" className={cn('group/select relative flex min-w-0 items-center', wrapperClassName)}>
    {prefix&&<span className="pointer-events-none absolute left-3 flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-4">{prefix}</span>}
    <select data-slot="native-select" className={cn(
      'w-full min-w-0 appearance-none rounded-lg border border-input bg-background pr-8 text-sm font-medium text-foreground shadow-xs outline-none transition-[color,box-shadow,border-color] hover:bg-accent/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50 text-ellipsis',
      size === 'sm' ? 'h-8 pl-2.5 text-[13px]' : 'h-9 pl-3',
      className)} {...props}>{children}</select>
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground"/>
  </div>
}
