import {cn} from '../../lib/utils'

// shadcn Tabs list look, but each item is a toggle button (aria-pressed), matching the existing semantics.
export function Segmented({className, ...props}) {
  return <div role="group" data-slot="tabs-list" className={cn('inline-flex h-9 items-center rounded-full bg-muted p-[3px] text-muted-foreground', className)} {...props}/>
}
export function SegmentedItem({className, active, ...props}) {
  return <button type="button" aria-pressed={active} data-state={active ? 'active' : 'inactive'} className={cn(
    'inline-flex h-full flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-3 text-[13px] font-medium leading-none transition-[color,box-shadow,background-color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm dark:data-[state=active]:border-input [&_svg]:size-4',
    className)} {...props}/>
}
