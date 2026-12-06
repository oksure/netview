import {cn} from '../../lib/utils'

export function Separator({orientation = 'horizontal', className, ...props}) {
  return <div role="none" data-slot="separator" className={cn('shrink-0 bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)} {...props}/>
}
