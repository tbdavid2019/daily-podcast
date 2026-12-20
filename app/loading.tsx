import { Skeleton } from '@/components/ui/skeleton'

export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="載入中">
      {[0, 1].map(item => (
        <div key={item} className="glass rounded-2xl p-6 sm:p-8 space-y-4">
          <Skeleton className="h-7 w-3/4 bg-zinc-200/80" />
          <Skeleton className="h-4 w-1/3 bg-zinc-200/80" />
          <div className="space-y-2 pt-2">
            <Skeleton className="h-4 w-full bg-zinc-200/80" />
            <Skeleton className="h-4 w-5/6 bg-zinc-200/80" />
            <Skeleton className="h-4 w-2/3 bg-zinc-200/80" />
          </div>
        </div>
      ))}
    </div>
  )
}
