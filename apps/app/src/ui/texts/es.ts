// SPDX-License-Identifier: GPL-3.0-or-later
// Every text the app shows, in Spanish. Nothing here names a pool, a proof, a fee or a note.
// " | " marks where a phrase ends. A line breaks there before it breaks inside a phrase.
import type { Problem } from '../../app/problem.js'
import { es as activity } from './activity.js'
import { es as privacy } from './privacy.js'
import { es as receive } from './receive.js'
import { es as words } from './words.js'

export const es = {
  loading: 'Abriendo Galeon…',
  noStart: 'Galeon no se pudo abrir en este navegador. Ábralo en Chrome actualizado.',
  testNetwork: 'Red de pruebas. No es dinero real.',
  back: 'Volver al inicio',
  usdc: (amount: string) => `${amount} USDC`,
  progress: 'Avance',
  dock: {
    label: 'Herramientas',
    back: 'Volver',
    help: 'Ayuda',
    exit: 'Salir',
    otherLanguage: 'English',
  },
  exit: {
    title: '¿Cerrar | la billetera?',
    body: 'Sus 12 palabras | la abren de nuevo, | aquí o en otro dispositivo. Téngalas a mano | antes de cerrar: nadie más | se las puede dar.',
    stay: 'Seguir aquí',
    leave: 'Cerrar la billetera',
  },
  help: {
    title: 'Ayuda',
    close: 'Entendido',
    start:
      'Por ahora, Galeon funciona | en una red de pruebas, | con dinero que no es real. No envíe aquí | dinero de verdad.',
    home: 'USDC es dinero digital | que busca valer | siempre un dólar. Si cierra o recarga esta página, | vuelve a su billetera | con sus 12 palabras.',
    words: words.help,
    withdraw:
      'Una dirección es como | un número de cuenta. Si usa una nueva cada vez, | es más difícil saber | que los envíos son suyos.',
    wait: 'El envío se prepara | en su propio dispositivo, | y por eso tarda | unos segundos. Las claves de su dinero | nunca salen de ahí.',
    return:
      'Cuando termine la revisión, | podrá enviar el dinero | sin mostrar | de qué pago salió, | aunque pueden quedar pistas. Si no quiere esperar, | puede sacarlo igual, | pero todos verán, | para siempre, | que era suyo.',
    questions: [
      {
        question: '¿Quién puede ver | mi dinero?',
        answer:
          'Su saldo está guardado | como de noche: | no se ve desde afuera. De cada pago | se ve quién lo hizo | y cuánto envió, | pero no a quién. Quien le paga | sí sabe que es para usted.',
      },
      {
        question: '¿Qué se ve | cuando envío?',
        answer:
          'El envío sale a la luz: | se ven el monto, la dirección y la hora, | pero no de qué pago salió. Aun así quedan pistas. Por ejemplo, que la use poca gente, | enviar justo lo que le pagaron, | hacerlo enseguida | o repetir la dirección.',
      },
    ],
    site: 'Conocer Galeon',
    newTab: 'se abre en otra pestaña',
  },
  address: {
    all: 'Ver la dirección completa',
    short: 'Ver solo el inicio y el final',
  },
  start: {
    title: 'Reciba dinero | en privado',
    body: 'Es simple: le llega un pago | y usted lo envía | a donde quiera.',
    create: 'Crear una billetera',
  },
  home: {
    title: 'Su saldo',
    show: 'Ver',
    showLabel: 'Ver el saldo',
    hide: 'Tapar',
    hideLabel: 'Tapar el saldo',
    covered: 'Saldo tapado',
    empty: 'Todavía no | le ha llegado dinero',
    emptyHint: 'Cuando llegue un pago, | lo verá aquí.',
    reviewing: 'Estamos revisando su pago. Cuando esté listo, | podrá enviarlo.',
    returning: 'Falta confirmar | el dinero que sacó | a la vista de todos.',
    ready: 'Ya puede enviar | su dinero.',
    partReady: 'Una parte | todavía está en revisión.',
    withdraw: 'Enviar',
    address: 'Para que le paguen, | comparta este código:',
    check: 'Revisar otra vez',
    updating: 'Actualizando | su saldo…',
    setAside:
      'Le enviaron un pago | que esta billetera | no puede usar. No está en su saldo. Avise a quien le paga.',
    outdated: 'No pudimos actualizar | su saldo. Puede que no esté al día.',
  },
  withdraw: {
    amountName: 'Monto',
    destinationName: 'Dirección',
    title: '¿Cuánto | quiere enviar?',
    allName: 'Todo',
    all: (amount: string) => `Todo, ${amount} USDC`,
    small: (amount: string, limit: string) =>
      `Agregar también ${amount} USDC de pagos menores de ${limit} USDC`,
    part: 'Una parte',
    partHint: 'Usted escribe el monto',
    amount: 'Monto en USDC',
    next: 'Seguir',
    nextWith: (amount: string) => `Seguir con ${amount} USDC`,
    destination: (amount: string) => `¿A dónde | envía ${amount} USDC?`,
    destinationHint: 'Pegue la dirección | de quien lo recibe. Puede ser otra suya.',
    where: '¿Dónde encuentro | una dirección?',
    whereAnswer:
      'Abra la billetera | o la plataforma de criptomonedas | donde quiere recibir el dinero. Elija recibir USDC | en la red Base | y copie la dirección. Si elige otra red, | el dinero se puede perder. Este es dinero de prueba, | así que una plataforma | no lo sumará a su cuenta.',
    used: 'Ya envió dinero | a esta dirección. Si la repite, | es más fácil saber | que los envíos son suyos.',
    change: 'Usar otra',
    repeat: 'Repetirla',
    placeholder: 'Empieza por 0x',
    review: 'Revise | antes de enviar',
    left: 'Le quedan',
    transfers: (count: number) =>
      `Su dinero sale en ${count} envíos | a esta dirección. Cualquiera puede ver | que llegan al mismo lugar.`,
    final: 'Un envío | no se puede deshacer.',
    submit: (amount: string) => `Enviar ${amount} USDC`,
  },
  return: {
    open: 'Sacarlo a la vista de todos',
    title: (amount: string) => `Sacar ${amount} USDC | a la vista de todos`,
    choose: 'Elija el pago',
    waiting: 'En revisión',
    checked: 'Ya revisado',
    returning: 'Enviado, sin confirmar',
    unknown: 'Se cortó la conexión | al enviarlo.',
    again:
      'Si no llegó, | puede intentarlo otra vez. Solo puede salir una vez, | y siempre a su dirección. Mientras tanto, | no puede enviarlo | a otra dirección.',
    yours: 'Su dirección',
    stays: 'Queda en su dirección. Esta aplicación | todavía no puede moverlo.',
    needs: 'Para enviarlo, su dirección | necesita un poco de ETH de prueba.',
    stoppedTitle: 'No terminamos | de sacarlo',
    doneTitle: 'El dinero | ya está afuera',
    done: 'El dinero está | en su dirección, | a la vista de todos. Esta aplicación | todavía no puede moverlo. Guarde sus 12 palabras.',
  },
  wait: {
    create: 'Creando | su billetera',
    prepare: 'Preparando | su envío',
    'prepare again': 'Preparando su envío | otra vez',
    send: 'Enviando | su dinero',
    check: 'Revisando | su envío',
    part: (part: number, parts: number) => `Parte ${part} de ${parts}.`,
    again: 'Hubo un cambio | y hay que prepararlo de nuevo. Va bien.',
    seconds: 'Son unos segundos.',
    usual: 'Suele tardar | unos 10 segundos. Deje la pantalla abierta.',
    slow: 'Está tardando | un poco más. Va bien, | deje la pantalla abierta.',
  },
  done: {
    title: 'Envío listo',
    to: 'Se envió a',
    close: 'Listo',
  },
  stopped: {
    title: 'El envío | no ha terminado',
    unknownTitle: 'No sabemos | si el dinero salió',
    nothingSent: 'No se envió nada. Su dinero | sigue en su saldo.',
    partSent: (sent: string, amount: string) => `Ya se enviaron ${sent} de ${amount} USDC.`,
    restKept: 'El resto | sigue en su saldo.',
    unsureTitle: 'Falta confirmar | el envío',
    unsure:
      'Todo el dinero salió, | pero no pudimos revisar | que siga registrado en la red. No haga otro envío todavía.',
    limited:
      'El servicio que hace los envíos | llegó a su límite de hoy. No haga otro envío | ni cierre esta página.',
    unchecked: 'No pudimos revisar | que sigan registrados en la red.',
    restUnknown: 'Falta averiguar | qué pasó con el resto.',
    keepOpen:
      'Averiguarlo puede tardar | cerca de una hora. Si cierra la página, | vuelva con sus 12 palabras | y espere una hora | antes de otro retiro.',
    retry: 'Intentar otra vez',
    check: 'Revisar ahora',
  },
  problems: {
    amount: 'Escriba un monto, | por ejemplo 25 o 25,50.',
    'amount changed': 'Su saldo cambió. Revise el monto | y siga otra vez.',
    'only small': 'Lo que puede enviar ahora | son pagos pequeños. Agréguelos | para enviarlos.',
    'needs small':
      'Para ese monto | hacen falta sus pagos pequeños. Agréguelos | o escriba un monto menor.',
    address: 'Esa dirección | no está completa | o tiene un error. Cópiela otra vez.',
    'own address': 'Esa dirección | es de esta misma billetera. Use otra.',
    'vault address': 'Esa dirección | es del sistema, no de una persona. Use otra.',
    'account address':
      'Esa dirección | es de una cuenta de Galeon. Todavía no se puede enviar dinero | a esas cuentas desde aquí, | porque no podrían usarlo. Pida una dirección | de otra billetera.',
    balance: 'No tiene tanto dinero. Escriba un monto menor.',
    waiting: 'Una parte de su dinero | todavía está en revisión. Espere | o envíe menos.',
    returning:
      'Una parte de su dinero | quizá ya salió | a la vista de todos, | y falta confirmarla. Envíe menos.',
    'high price': 'Enviarlo | cuesta demasiado ahora. Intente más tarde.',
    offline: 'Se quedó sin internet.',
    unknown: 'Se cortó la conexión | al enviarlo. No haga otro envío: | primero revisamos este.',
    expired: 'El envío | no alcanzó a salir a tiempo.',
    changed: 'Hubo muchos cambios | mientras lo preparábamos.',
    download: 'No se pudo descargar | un archivo. Revise su internet.',
    file: 'Un archivo de la aplicación | llegó dañado | y no lo usamos.',
    spent: 'Ese dinero ya salió | de esta billetera. Revise su saldo.',
    sender: 'El servicio | que hace los envíos | no está disponible. Intente más tarde.',
    refused:
      'La red rechazó el envío, | que gastó un poco | de su ETH de prueba. Su dinero | sigue en su saldo.',
    'no gas':
      'Falta ETH de prueba | para pagar el envío. Pida un poco | para esta dirección | e intente otra vez.',
    create: 'No se pudo crear | la billetera. Intente otra vez.',
    update:
      'El sistema cambió | y esta aplicación todavía no | está al día. Por ahora | no se pueden crear billeteras. Intente más tarde.',
    failed: 'Algo falló | en este dispositivo. Intente otra vez.',
  } satisfies Record<Problem, string>,
  words,
  receive,
  activity,
  privacy,
}

export type Texts = typeof es
