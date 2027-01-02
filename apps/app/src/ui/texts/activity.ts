// SPDX-License-Identifier: GPL-3.0-or-later
// What came in and what went out. The rules are in es.ts.
import type { Activity, PaymentState } from '../../wallet/activity.js'

export const es = {
  title: 'Actividad',
  /** The button that leads here. */
  open: 'Actividad',
  empty: 'Todavía no | hay movimientos',
  emptyHint: 'Aquí verá lo que reciba | y lo que envíe.',
  kinds: {
    received: 'Recibido',
    sent: 'Enviado',
    public: 'Retirado sin privacidad',
  } satisfies Record<Activity['kind'], string>,
  states: {
    waiting: 'En revisión',
    ready: 'Revisado',
    taken: 'Salió sin privacidad',
  } satisfies Record<PaymentState, string>,
  /** The state of what went out. It is in the history only once it did. */
  done: 'Hecho',
  more: 'Ver más',
  updating: 'Actualizando | la lista…',
  outdated: 'No pudimos actualizar | la lista. Puede que no esté al día.',
  state: 'Estado',
  time: 'Fecha',
  to: 'Llegó a su dirección',
  transaction: 'Transacción',
  unnamed: 'Esta lista no guarda | a qué dirección lo envió. Se ve en el explorador.',
  explorer: 'Ver en el explorador',
  newTab: 'se abre en otra pestaña',
  explorerKnows:
    'Es un sitio de otra empresa: | al abrirlo sabrá que alguien | miró este movimiento.',
  share: 'Compartir',
  copy: 'Copiar',
  copied: 'Comprobante copiado.',
  notShared: 'No se pudo compartir.',
}

export const en: typeof es = {
  title: 'Activity',
  open: 'Activity',
  empty: 'Nothing here yet',
  emptyHint: 'You will see here | what you receive | and what you send.',
  kinds: {
    received: 'Received',
    sent: 'Sent',
    public: 'Taken out without privacy',
  },
  states: {
    waiting: 'Being checked',
    ready: 'Checked',
    taken: 'Left without privacy',
  },
  done: 'Done',
  more: 'Show more',
  updating: 'Updating | the list…',
  outdated: 'We could not update | the list. It may be out of date.',
  state: 'Status',
  time: 'Date',
  to: 'Went to your address',
  transaction: 'Transaction',
  unnamed: 'This list doesn’t keep | which address you sent it to. The explorer shows it.',
  explorer: 'See it in the explorer',
  newTab: 'opens in another tab',
  explorerKnows:
    'It is another company’s site: | when you open it, it will know | that someone looked at this transaction.',
  share: 'Share',
  copy: 'Copy',
  copied: 'Receipt copied.',
  notShared: 'It could not be shared.',
}
