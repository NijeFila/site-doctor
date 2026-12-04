import {
  formatDate,
  num,
  str,
  type MessageBundle,
  type TranslationOf,
} from '../../i18n/catalog.js';

export const en = {
  checks: {
    'domain.registration': {
      title: 'Domain registration',
      limitations: [
        'Registration data comes from the registry’s RDAP service. Registries may redact or delay it, and expiry dates often move forward only when the registrar renews.',
      ],
      outcomes: {
        active: {
          summary: (p) =>
            `${str(p, 'zone')} is registered${str(p, 'registrar') ? ` with ${str(p, 'registrar')}` : ''} until ${formatDate(str(p, 'expires'), 'en')} (${num(p, 'daysLeft')} days).`,
        },
        'active-no-date': {
          summary: (p) =>
            `${str(p, 'zone')} is registered. The registry does not publish an expiry date.`,
        },
        'expires-soon': {
          summary: (p) =>
            `${str(p, 'zone')} expires on ${formatDate(str(p, 'expires'), 'en')}, in ${num(p, 'daysLeft')} days.`,
          action:
            'Make sure the domain is set to renew automatically and the payment method on file is valid.',
        },
        'expires-very-soon': {
          summary: (p) =>
            `${str(p, 'zone')} expires in ${num(p, 'daysLeft')} days. When it lapses, the website and email stop working.`,
          action: 'Renew the domain now.',
        },
        expired: {
          summary: (p) => `${str(p, 'zone')} expired on ${formatDate(str(p, 'expires'), 'en')}.`,
          action:
            'Renew it with your registrar right away; after the grace period it can be deleted and registered by someone else.',
        },
        'grace-period': {
          summary: (p) =>
            `${str(p, 'zone')} passed its expiry date and is in the renewal grace period.`,
          action: 'Confirm the renewal with your registrar.',
        },
        'on-hold': {
          summary: (p) =>
            `${str(p, 'zone')} is on hold at the registry. It is removed from DNS, so the website and email do not work.`,
          action:
            'Contact your registrar. Holds usually follow unpaid renewals, unverified owner contact details, or abuse reports.',
        },
        'pending-delete': {
          summary: (p) =>
            `${str(p, 'zone')} is being deleted by the registry (${str(p, 'statuses')}).`,
          action:
            'Contact your registrar immediately; restoring a domain in redemption is still possible for a short time, usually for a fee.',
        },
        'not-found': {
          summary: (p) =>
            `The registry’s RDAP service (${str(p, 'server')}) has no record of ${str(p, 'zone')}.`,
        },
        'no-rdap': {
          summary: (p) =>
            `The registry for .${str(p, 'tld')} does not offer RDAP, so registration data cannot be read automatically.`,
          action: 'Check the expiry date in your registrar’s control panel.',
        },
        'no-zone': { summary: 'This name is not under a public suffix.' },
        'not-measured': { summary: 'The registry’s RDAP service could not be reached this time.' },
      },
    },
  },
  labels: {
    registrar: 'Registrar',
    statuses: 'Registry status',
    events: 'Registration events',
    action: 'Event',
    date: 'Date',
    registry_nameservers: 'Nameservers at the registry',
    delegation_signed: 'DNSSEC delegation',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'domain.registration': {
      title: 'Registracija domena',
      limitations: [
        'Podaci o registraciji dolaze iz RDAP servisa registra. Registri ih mogu sakriti ili kasniti sa njima, a datum isteka se često pomera tek kada registrar obnovi domen.',
      ],
      outcomes: {
        active: {
          summary: (p) =>
            `${str(p, 'zone')} je registrovan${str(p, 'registrar') ? ` kod registra ${str(p, 'registrar')}` : ''} do ${formatDate(str(p, 'expires'), 'sr')} (još ${num(p, 'daysLeft')} dana).`,
        },
        'active-no-date': {
          summary: (p) => `${str(p, 'zone')} je registrovan. Registar ne objavljuje datum isteka.`,
        },
        'expires-soon': {
          summary: (p) =>
            `${str(p, 'zone')} ističe ${formatDate(str(p, 'expires'), 'sr')}, za ${num(p, 'daysLeft')} dana.`,
          action:
            'Proverite da je uključeno automatsko obnavljanje i da je sačuvani način plaćanja ispravan.',
        },
        'expires-very-soon': {
          summary: (p) =>
            `${str(p, 'zone')} ističe za ${num(p, 'daysLeft')} dana. Kad istekne, sajt i email prestaju da rade.`,
          action: 'Obnovite domen odmah.',
        },
        expired: {
          summary: (p) => `${str(p, 'zone')} je istekao ${formatDate(str(p, 'expires'), 'sr')}.`,
          action:
            'Obnovite ga odmah kod registra; posle perioda mirovanja može biti obrisan i registrovan od strane nekog drugog.',
        },
        'grace-period': {
          summary: (p) =>
            `${str(p, 'zone')} je prošao datum isteka i nalazi se u periodu za obnovu.`,
          action: 'Potvrdite obnovu kod registra.',
        },
        'on-hold': {
          summary: (p) =>
            `${str(p, 'zone')} je blokiran kod registra (hold). Uklonjen je iz DNS-a, pa sajt i email ne rade.`,
          action:
            'Kontaktirajte registra. Blokada obično prati neplaćenu obnovu, nepotvrđene podatke vlasnika ili prijavu zloupotrebe.',
        },
        'pending-delete': {
          summary: (p) =>
            `${str(p, 'zone')} je u postupku brisanja kod registra (${str(p, 'statuses')}).`,
          action:
            'Odmah kontaktirajte registra; vraćanje domena u periodu otkupa je još kratko moguće, obično uz naknadu.',
        },
        'not-found': {
          summary: (p) =>
            `RDAP servis registra (${str(p, 'server')}) nema podatke o domenu ${str(p, 'zone')}.`,
        },
        'no-rdap': {
          summary: (p) =>
            `Registar za .${str(p, 'tld')} ne nudi RDAP, pa podaci o registraciji ne mogu da se pročitaju automatski.`,
          action: 'Datum isteka proverite u kontrolnom panelu registra.',
        },
        'no-zone': { summary: 'Ovo ime nije pod javnim sufiksom.' },
        'not-measured': { summary: 'RDAP servis registra ovaj put nije bio dostupan.' },
      },
    },
  },
  labels: {
    registrar: 'Registar',
    statuses: 'Status kod registra',
    events: 'Događaji registracije',
    action: 'Događaj',
    date: 'Datum',
    registry_nameservers: 'Nameserveri kod registra',
    delegation_signed: 'DNSSEC delegacija',
  },
};
