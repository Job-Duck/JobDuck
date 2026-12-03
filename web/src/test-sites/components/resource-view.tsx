import type { ReactNode } from 'react'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import type { Resource } from '../use-resource'

interface ResourceViewProps<T> {
  resource: Resource<T>
  onRetry: () => void
  signIn: ReactNode
  failure?: (httpStatus: number | undefined, message: string) => ReactNode
  children: (data: T) => ReactNode
}

export function ResourceView<T>({ resource, onRetry, signIn, failure, children }: ResourceViewProps<T>) {
  switch (resource.status) {
    case 'loading':
      return <LoadSkeleton />
    case 'sign-in':
      return signIn
    case 'error':
      return failure?.(resource.httpStatus, resource.message) ?? <LoadError message={resource.message} onRetry={onRetry} />
    case 'ready':
      return children(resource.data)
  }
}
