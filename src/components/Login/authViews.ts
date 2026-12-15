/**
 * Las tres vistas del formulario de acceso, con sus textos y sus campos.
 *
 * Antes cada diferencia entre vistas se resolvía con los booleanos
 * `isLoginView` / `isSignupView` / `isResetView`, que aparecían quince veces
 * repartidas por el componente, más un ternario de cuatro niveles para la
 * etiqueta del botón. Con la tabla acá, agregar o cambiar una vista es tocar un
 * solo lugar.
 */
/**
 * Largo mínimo de una contraseña nueva. Tiene que coincidir con *Minimum password
 * length* de Supabase Auth: el cliente avisa antes de mandar, pero el que manda es
 * Supabase.
 *
 * Se exige solo al crear una contraseña (registro y cambio desde el perfil), nunca
 * al ingresar: quien se registró cuando el mínimo era 6 tiene que poder seguir
 * entrando con la que tiene.
 */
export const MIN_PASSWORD_LENGTH = 8

export const PASSWORD_TOO_SHORT = `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`

export const AUTH_VIEWS = {
  login: {
    subtitle: 'Ingresá a tu cuenta',
    action: 'Ingresar',
    loadingAction: 'Cargando...',
    needsPassword: true,
    // Ingresar con una contraseña que ya existe: no se le exige el mínimo.
    createsPassword: false,
    needsProfile: false,
  },
  signup: {
    subtitle: 'Creá tu cuenta',
    action: 'Registrarse',
    loadingAction: 'Cargando...',
    needsPassword: true,
    createsPassword: true,
    // Nombre del equipo y nombre completo: solo al registrarse.
    needsProfile: true,
  },
  reset: {
    subtitle: 'Recuperá el acceso por email',
    action: 'Enviar enlace de recuperación',
    loadingAction: 'Enviando enlace...',
    needsPassword: false,
    createsPassword: false,
    needsProfile: false,
  },
}

export type AuthView = keyof typeof AUTH_VIEWS

const isAuthView = (view: string): view is AuthView => Object.hasOwn(AUTH_VIEWS, view)

/** La configuración de una vista; una desconocida cae en la de ingresar. */
export const getAuthView = (view: string) =>
  isAuthView(view) ? AUTH_VIEWS[view] : AUTH_VIEWS.login

export const EMPTY_FIELD_ERRORS = {
  username: '',
  fullName: '',
  email: '',
  password: '',
  general: '',
}

/**
 * Valida los campos que la vista pide y devuelve todos los errores juntos.
 *
 * Antes se validaba en dos tramos: email y contraseña antes de arrancar el envío
 * y de a un error por vez, y los dos campos del perfil ya adentro del `try`, o sea
 * después de haber puesto el formulario en estado "enviando". Acá es una sola
 * pasada, sin efectos y con todo lo que falta a la vista.
 *
 * Se valida con `.trim()` porque los inputs son `required`: el navegador ya
 * bloquea el vacío, así que lo único que llega hasta acá son los campos con solo
 * espacios.
 *
 */

/** Los cuatro campos que puede tener el formulario, según la vista. */
export interface AuthFormValues {
  email?: string
  password?: string
  username?: string
  fullName?: string
}

/**
 * El mapa de errores por campo; vacío si está todo bien.
 *
 * Se deriva de `EMPTY_FIELD_ERRORS` en vez de escribirse aparte: así el formulario
 * y la validación no pueden quedar con campos distintos.
 */
export type AuthFieldErrors = typeof EMPTY_FIELD_ERRORS

export const validateAuthForm = (
  view: string,
  { email, password, username, fullName }: AuthFormValues = {}
): AuthFieldErrors => {
  const config = getAuthView(view)
  const errors = { ...EMPTY_FIELD_ERRORS }

  if (!email?.trim()) errors.email = 'Ingresá tu email.'
  if (config.needsPassword && !password?.trim()) errors.password = 'Ingresá tu contraseña.'
  else if (config.createsPassword && (password?.length ?? 0) < MIN_PASSWORD_LENGTH) {
    errors.password = PASSWORD_TOO_SHORT
  }

  if (config.needsProfile) {
    if (!username?.trim()) errors.username = 'Ingresá el nombre del equipo.'
    if (!fullName?.trim()) errors.fullName = 'Ingresá tu nombre completo.'
  }

  return errors
}

/** Si un mapa de errores tiene alguno. */
export const hasErrors = (errors: AuthFieldErrors) => Object.values(errors).some(Boolean)

/** El texto del botón principal según la vista y si está esperando respuesta. */
export const getActionLabel = (view: string, isLoading: boolean) => {
  const config = getAuthView(view)
  return isLoading ? config.loadingAction : config.action
}

/** Segundos restantes como `mm:ss`. */
export const formatCountdown = (totalSeconds: number) => {
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0')
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}
