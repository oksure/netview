import {Slot} from '@radix-ui/react-slot'
import {cva} from 'class-variance-authority'
import {cn} from '../../lib/utils'

// shadcn/ui Button. Labels centre through inline-flex + leading-none.
export const buttonVariants = cva(
  "inline-flex shrink-0 items-center rounded-lg justify-center gap-2 whitespace-nowrap text-sm font-medium leading-none transition-[color,background-color,border-color,box-shadow] outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:border-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary-fill text-primary-foreground shadow-xs hover:bg-primary-fill-hover',
        outline: 'border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground',
        secondary: 'bg-secondary text-foreground hover:bg-surface-3',
        ghost: 'text-ink-2 hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4',
        sm: 'h-8 gap-1.5 px-3 text-[13px]',
        xs: 'h-7 gap-1 px-2 text-xs',
        lg: 'h-10 px-5',
        icon: 'size-9',
        'icon-sm': 'size-8',
        'icon-xs': 'size-7',
      },
    },
    defaultVariants: {variant: 'default', size: 'default'},
  },
)

export function Button({className, variant, size, asChild = false, type = 'button', ...props}) {
  const Comp = asChild ? Slot : 'button'
  return <Comp data-slot="button" type={asChild ? undefined : type} className={cn(buttonVariants({variant, size, className}))} {...props}/>
}
