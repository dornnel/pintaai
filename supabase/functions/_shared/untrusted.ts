// E-mail templates interpolate these values into HTML, so no value may open a tag.
export function withoutMarkup<T>(value: T): T {
  if (typeof value === 'string') return value.replace(/[<>]/g, '') as T
  if (Array.isArray(value)) return value.map(withoutMarkup) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutMarkup(v)])) as T
  }
  return value
}

export const signupRole = (requested: unknown): 'customer' | 'painter' => (requested === 'painter' ? 'painter' : 'customer')
