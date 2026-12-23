// SPDX-License-Identifier: GPL-3.0-or-later
// Every text the app shows. Nothing here names a pool, a proof, a fee or a note.
import type { Problem } from '../app/problem.js'

export const texts = {
  simulated: 'Prueba con una bóveda simulada. No es dinero real.',
  currency: 'USDC',
  back: 'Volver al inicio',
  start: {
    title: 'Pruebe cómo recibir y retirar dinero',
    body: 'Cree una billetera de prueba, reciba un pago y retírelo.',
    closing: 'Nada se guarda. Al cerrar o recargar esta página, la billetera se borra.',
    create: 'Crear mi billetera',
  },
  home: {
    title: 'Su dinero',
    empty: 'Todavía no le ha llegado dinero.',
    coming: 'Viene un pago en camino.',
    reviewing: (amount: string) => `Le llegó un pago. Estamos revisando ${amount} USDC.`,
    reviewingHint: 'Cuando termine la revisión, podrá retirarlo.',
    available: (amount: string) => `Puede retirar ${amount} USDC.`,
    withdraw: 'Retirar',
    receive: 'Recibir un pago de prueba',
    check: 'Revisar otra vez',
    closing: 'No cierre ni recargue esta página: la billetera se borra y no se puede recuperar.',
  },
  withdraw: {
    title: '¿Cuánto quiere retirar?',
    all: (amount: string) => `Todo, ${amount} USDC (recomendado)`,
    part: 'Una parte',
    amount: 'Monto en USDC',
    destination: '¿A dónde lo envía?',
    destinationHint: 'Ya pusimos una dirección nueva de prueba. Use una distinta en cada retiro.',
    final: 'Un retiro no se puede devolver.',
    submit: 'Retirar',
  },
  wait: {
    create: 'Creando su billetera',
    prepare: 'Preparando su retiro',
    'prepare again': 'Preparando su retiro otra vez',
    send: 'Enviando su retiro',
    part: (part: number, parts: number) => `Envío ${part} de ${parts}.`,
    again: 'Hubo un cambio y hay que prepararlo de nuevo. Va bien.',
    stay: 'Deje esta pantalla abierta.',
    slow: 'En este teléfono tarda un poco más. Va bien, deje la pantalla abierta.',
    seconds: (seconds: number) => `${seconds} segundos`,
  },
  done: {
    title: 'Retiro listo',
    body: (amount: string) => `Se enviaron ${amount} USDC a esta dirección:`,
    close: 'Listo',
  },
  stopped: {
    title: 'El retiro no ha terminado',
    unknownTitle: 'No sabemos si el retiro salió',
    nothingSent: 'Su dinero sigue en su saldo.',
    partSent: (sent: string, amount: string) =>
      `Ya se enviaron ${sent} de ${amount} USDC. El resto sigue en su saldo.`,
    retry: 'Intentar otra vez',
    check: 'Revisar ahora',
  },
  problems: {
    amount: 'Escriba un monto, por ejemplo 25 o 25,50.',
    address: 'Esa dirección no está completa. Cópiela otra vez.',
    balance: 'No tiene tanto dinero. Escriba un monto menor.',
    waiting: 'Una parte de su dinero todavía está en revisión. Espere o retire menos.',
    offline: 'Se quedó sin internet. No se envió nada.',
    unknown: 'Se cortó la conexión al enviarlo. No haga otro retiro: primero revisamos este.',
    changed: 'Hubo muchos cambios mientras lo preparábamos. No se envió nada.',
    download: 'No se pudo descargar un archivo. Revise su internet.',
    file: 'Un archivo de la aplicación llegó dañado y no lo usamos.',
    failed: 'Algo falló en este teléfono. Intente otra vez.',
  } satisfies Record<Problem, string>,
} as const
