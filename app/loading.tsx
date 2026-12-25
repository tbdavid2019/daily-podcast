import { Skeleton } from '@/components/ui/skeleton'

export default function Loading() {
  return (
    <div aria-busy="true" aria-label="載入中">
      <Skeleton className="h-44 w-full rounded-2xl bg-zinc-200/80" />
    </div>
  )
}
