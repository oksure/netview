import {cn} from '../../lib/utils'

export function Kbd({className, ...props}) {
  return <kbd data-slot="kbd" className={cn('pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded-[5px] border bg-muted px-1 font-mono text-[10.5px] font-medium text-muted-foreground', className)} {...props}/>
}
