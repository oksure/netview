import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import {cn} from '../../lib/utils'

export const TooltipProvider = ({delayDuration = 300, ...props}) => <TooltipPrimitive.Provider delayDuration={delayDuration} {...props}/>

// Wraps one trigger. The trigger keeps its own aria-label; the tooltip only adds the visible hint.
export function Tooltip({content, side = 'bottom', align = 'center', children}) {
  if (!content) return children
  return <TooltipPrimitive.Root>
    <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content side={side} align={align} sideOffset={6} className={cn('z-50 w-fit rounded-md bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-md animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95')}>
        {content}
        <TooltipPrimitive.Arrow className="fill-foreground" width={10} height={5}/>
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>
}
