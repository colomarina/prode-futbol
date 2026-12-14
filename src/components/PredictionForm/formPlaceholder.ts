/**
 * Qué pantalla mostrar antes del formulario, cuando todavía no hay nada que
 * pronosticar.
 *
 * Eran cuatro `return` tempranos casi idénticos —`<div className="container">` más
 * un `LoadingState` o un `EmptyState`—, y el orden entre ellos es la única cosa
 * que importa: se pregunta por las fechas antes que por los partidos, porque sin
 * fechas los partidos nunca van a llegar.
 *
 * El quinto caso (la fecha existe pero no tiene partidos) no está acá: ese sí
 * muestra el selector, para que el usuario pueda irse a otra fecha.
 *
 */
import type { Round } from '../../types/domain'

/**
 * Lo que muestra la pantalla mientras no hay nada que pronosticar.
 *
 * `skeleton` se distingue de `loading` porque no tapa la pantalla: cuando lo unico
 * que falta son los partidos o los pronosticos, las fechas ya estan y el selector se
 * puede mostrar, asi que el esqueleto va donde van a ir las tarjetas y el resto de la
 * pantalla queda en su lugar. `loading` es el spinner de pantalla completa, para cuando
 * todavia no hay ni fechas y no hay nada que dibujar alrededor.
 */
export type FormPlaceholder =
  | { type: 'loading'; message: string }
  | { type: 'skeleton' }
  | { type: 'empty'; title: string; description: string }
  /**
   * Falló una consulta. `withSelector` dice si las fechas llegaron: si sí, el selector
   * se sigue mostrando para poder irse a otra fecha.
   */
  | { type: 'error'; message: string; withSelector: boolean }

/**
 * Si fallan los pronósticos, el formulario **no se dibuja**. Antes se dibujaba igual,
 * sin lo guardado: goles vacíos y el local como clasificado por penales. Un usuario
 * que lo completaba de nuevo y guardaba pisaba lo que tenía.
 */
const PREDICTIONS_ERROR =
  'No pudimos cargar tus pronósticos. Para no pisar lo que ya tenías guardado, no se puede editar hasta que carguen.'

export const getFormPlaceholder = ({
  roundsLoading,
  rounds,
  roundsError,
  matchesLoading,
  matchesError,
  predictionsLoading,
  predictionsError,
  selectedRound,
}: {
  roundsLoading?: boolean
  rounds?: Round[] | null
  roundsError?: string | null
  matchesLoading?: boolean
  matchesError?: string | null
  predictionsLoading?: boolean
  predictionsError?: string | null
  selectedRound?: number | null
}): FormPlaceholder | null => {
  if (roundsLoading) {
    return { type: 'loading', message: 'Cargando información...' }
  }

  // Sin esto, una consulta de fechas que falla se veía como "No hay fechas disponibles".
  if (roundsError) {
    return {
      type: 'error',
      message: 'No pudimos cargar las fechas del torneo.',
      withSelector: false,
    }
  }

  if (!rounds || rounds.length === 0) {
    return {
      type: 'empty',
      title: 'No hay fechas disponibles',
      description: 'Esperá a que el administrador cree las fechas del torneo',
    }
  }

  // Las fechas ya llegaron, asi que el selector se puede dibujar: lo unico que
  // falta son las tarjetas de los partidos, y ese hueco lo llena el esqueleto.
  //
  // Los pronosticos tambien se esperan, aunque las tarjetas se podrian dibujar sin
  // ellos: una tarjeta que se monta sin saber que hay guardado siembra el
  // clasificado por penales con el local, y cuando lo guardado llega ya no lo pisa.
  // Segun que consulta resolviera primero, al recargar se veia la eleccion del
  // usuario o el local, y guardar en ese estado la sobreescribia.
  if (matchesLoading || predictionsLoading) {
    return { type: 'skeleton' }
  }

  // Después del esqueleto: mientras React Query reintenta, la consulta sigue
  // pendiente y el error recién llega cuando se agotan los reintentos.
  if (predictionsError) {
    return { type: 'error', message: PREDICTIONS_ERROR, withSelector: true }
  }

  if (matchesError) {
    return {
      type: 'error',
      message: 'No pudimos cargar los partidos de esta fecha.',
      withSelector: true,
    }
  }

  // Las fechas ya están pero la auto-selección todavía no corrió su efecto.
  if (!selectedRound) {
    return { type: 'loading', message: 'Preparando información...' }
  }

  return null
}
