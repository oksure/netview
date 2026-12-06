import {cn} from '../../lib/utils'

export const Card = ({as: Tag = 'div', className, ...p}) => <Tag data-slot="card" className={cn('flex flex-col rounded-xl border bg-card text-foreground shadow-xs', className)} {...p}/>
export const CardHeader = ({className, ...p}) => <div data-slot="card-header" className={cn('flex flex-col gap-1.5 px-4 pt-4', className)} {...p}/>
export const CardTitle = ({className, ...p}) => <div data-slot="card-title" className={cn('text-sm font-semibold leading-none', className)} {...p}/>
export const CardDescription = ({className, ...p}) => <div data-slot="card-description" className={cn('text-[13px] text-muted-foreground', className)} {...p}/>
export const CardContent = ({className, ...p}) => <div data-slot="card-content" className={cn('px-4 pb-4', className)} {...p}/>
