import {cva} from 'class-variance-authority'
import {cn} from '../../lib/utils'

export const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium leading-4 [&>svg]:size-3 [&>svg]:pointer-events-none',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary-fill text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-ink-2',
        outline: 'border-border text-ink-2',
        brand: 'border-brand-line bg-brand-soft text-primary',
      },
    },
    defaultVariants: {variant: 'outline'},
  },
)

export function Badge({className, variant, ...props}) {
  return <span data-slot="badge" className={cn(badgeVariants({variant}), className)} {...props}/>
}
