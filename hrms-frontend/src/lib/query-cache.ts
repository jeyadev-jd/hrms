import { hashKey, QueryCache, QueryClient } from '@tanstack/react-query';

const errorStatus = (error: unknown) => error instanceof Error && 'status' in error ? error.status : undefined;

// FR-PRV-004: query identity is scoped to a user, including when two users query the same endpoint.
export function createSessionQueryClient(userId: string) {
  const queryCache = new QueryCache({
    onError: (error) => { if (errorStatus(error) === 401) queryCache.clear(); },
  });
  return new QueryClient({
    queryCache,
    defaultOptions: {
      queries: {
        queryKeyHashFn: (key) => hashKey([userId, key]),
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (attempt, error) => {
          const status = errorStatus(error);
          return !(typeof status === 'number' && status < 500) && attempt < 2;
        },
      },
    },
  });
}
