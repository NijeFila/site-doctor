import type { MessageParams } from '../../report/types.js';
import {
  formatDate,
  num,
  str,
  type MessageBundle,
  type OutcomeMessages,
  type TranslationOf,
} from '../../i18n/catalog.js';

function timeLeftEn(p: MessageParams): string {
  const days = num(p, 'daysLeft');
  if (days >= 2) return `${days} days`;
  const hours = num(p, 'hoursLeft');
  return hours >= 2 ? `${hours} hours` : 'less than two hours';
}

function timeLeftSr(p: MessageParams): string {
  const days = num(p, 'daysLeft');
  if (days >= 2) return `${days} dana`;
  const hours = num(p, 'hoursLeft');
  return hours >= 2 ? `${hours} sati` : 'manje od dva sata';
}

/** Outcomes shared by the checks that depend on tls.certificate-trust getting a handshake. */
const deferredEn: Record<'no-certificate' | 'not-measured' | 'unreachable', OutcomeMessages> = {
  'no-certificate': {
    summary: 'No certificate could be read. See “Certificate is trusted” for the reason.',
  },
  'not-measured': {
    summary:
      'The TLS handshake could not be completed on our side, so this says nothing about your certificate.',
  },
  unreachable: {
    summary:
      'The server could not be reached, so there is no certificate to inspect. See “Website responds”.',
  },
};
const deferredSr: typeof deferredEn = {
  'no-certificate': {
    summary: 'Sertifikat nije mogao da se pročita. Razlog je u proveri „Sertifikat je pouzdan”.',
  },
  'not-measured': {
    summary:
      'TLS povezivanje nije završeno na našoj strani, pa ovo ništa ne govori o vašem sertifikatu.',
  },
  unreachable: {
    summary: 'Server nije dostupan, pa nema sertifikata za pregled. Pogledajte „Sajt odgovara”.',
  },
};

export const en = {
  checks: {
    'tls.certificate-trust': {
      title: 'Certificate is trusted',
      limitations: [
        'Trust is judged against the root certificates bundled with Node.js (Mozilla’s list). Very old devices may trust fewer roots.',
      ],
      outcomes: {
        trusted: {
          summary: (p) => `Browsers trust the certificate. It was issued by ${str(p, 'issuer')}.`,
        },
        'see-validity': {
          summary:
            'The certificate is outside its validity period. See “Certificate expiry” for the dates.',
        },
        'self-signed': {
          summary:
            'The certificate is self-signed, so no browser trusts it. Visitors see a full-page security warning.',
          action:
            'Replace it with a certificate from a public certificate authority. Let’s Encrypt issues them for free, and most hosting panels can do it automatically.',
        },
        revoked: {
          summary: 'The certificate authority has revoked this certificate.',
          action: 'Install a newly issued certificate.',
        },
        'incomplete-chain': {
          summary:
            'The server sends its certificate without the intermediate certificate that links it to a trusted root. Desktop browsers often repair this on their own; many phones, apps, payment and API clients, and crawlers fail instead.',
          action:
            'Configure the server with the full chain file your certificate authority provides (often called fullchain.pem or “certificate bundle”), not the certificate alone.',
        },
        'untrusted-issuer': {
          summary: (p) =>
            `The certificate chain ends at an issuer browsers do not trust (${str(p, 'issuer')}).`,
          action: 'Use a certificate from a publicly trusted certificate authority.',
        },
        untrusted: {
          summary: (p) =>
            `The certificate could not be verified (${str(p, 'error')}). Browsers will show a security warning.`,
          action: 'Reinstall a valid certificate together with its full chain.',
        },
        'handshake-failed': {
          summary: (p) =>
            `${str(p, 'hostname')} accepts connections on port 443, but the secure handshake fails, so browsers cannot open the HTTPS site.`,
          action:
            'Check that a certificate is installed for this hostname and that the server supports TLS 1.2 or 1.3.',
        },
        'no-https': {
          summary: (p) =>
            `Nothing answers on port 443 for ${str(p, 'hostname')}, so the website has no HTTPS version.`,
          action: 'Enable HTTPS. Most hosts can issue a free certificate automatically.',
        },
        ...deferredEn,
      },
    },
    'tls.hostname': {
      title: 'Certificate matches the address',
      outcomes: {
        covered: { summary: (p) => `The certificate is valid for ${str(p, 'hostname')}.` },
        mismatch: {
          summary: (p) =>
            `The certificate is not valid for ${str(p, 'hostname')}; it covers ${str(p, 'names') || 'other names'}. Browsers show a security warning.`,
          action: (p) =>
            `Issue a certificate that includes ${str(p, 'hostname')}, or check that the server picks the right certificate for this name.`,
        },
        ...deferredEn,
      },
    },
    'tls.expiry': {
      title: 'Certificate expiry',
      outcomes: {
        valid: {
          summary: (p) =>
            `The certificate is valid until ${formatDate(str(p, 'notAfter'), 'en')} (${timeLeftEn(p)} from now).`,
        },
        'expires-soon': {
          summary: (p) =>
            `The certificate expires on ${formatDate(str(p, 'notAfter'), 'en')}, in ${timeLeftEn(p)}. Automatic renewal normally happens earlier, so it may not be working.`,
          action: 'Check that automatic renewal is running, or renew the certificate now.',
        },
        'expires-very-soon': {
          summary: (p) =>
            `The certificate expires in ${timeLeftEn(p)}. After that, visitors see a security warning.`,
          action: 'Renew the certificate now and find out why automatic renewal did not.',
        },
        expired: {
          summary: (p) =>
            `The certificate expired on ${formatDate(str(p, 'notAfter'), 'en')}. Visitors see a security warning instead of the website.`,
          action: 'Renew the certificate now.',
        },
        'not-yet-valid': {
          summary: (p) =>
            `The certificate only becomes valid on ${formatDate(str(p, 'notBefore'), 'en')}. Until then browsers reject it.`,
          action: 'Check the server clock and install a certificate that is valid now.',
        },
        ...deferredEn,
      },
    },
    'tls.certificate-details': {
      title: 'Certificate key and signature',
      outcomes: {
        ok: {
          summary: (p) =>
            `The certificate uses a ${str(p, 'key')} key and a current signature algorithm.`,
        },
        'weak-key': {
          summary: (p) =>
            `The certificate uses a ${str(p, 'key')} key, which is too short to be considered secure.`,
          action: 'Issue a new certificate with an RSA key of at least 2048 bits or an ECDSA key.',
        },
        'weak-signature': {
          summary: (p) =>
            `The certificate is signed with ${str(p, 'signature')}, an algorithm browsers no longer accept.`,
          action: 'Issue a new certificate; current authorities sign with SHA-256 or stronger.',
        },
        ...deferredEn,
      },
    },
    'tls.protocol': {
      title: 'TLS version',
      limitations: [
        'Shows the version negotiated with a client that supports TLS 1.2 and 1.3. Whether the server also accepts older versions is not tested.',
      ],
      outcomes: {
        modern: { summary: (p) => `The connection uses ${str(p, 'protocol')}.` },
        legacy: {
          summary: (p) =>
            `The connection uses ${str(p, 'protocol')}, an outdated version that current browsers refuse.`,
          action: 'Enable TLS 1.2 and 1.3 on the server.',
        },
        unknown: { summary: 'The TLS version could not be determined.' },
        ...deferredEn,
      },
    },
  },
  labels: {
    subject: 'Subject',
    issuer: 'Issuer',
    not_before: 'Valid from',
    not_after: 'Valid until',
    subject_alt_names: 'Names covered',
    fingerprint_sha256: 'SHA-256 fingerprint',
    chain: 'Certificates sent by the server',
    verification_error: 'Verification error',
    public_key: 'Public key',
    signature_algorithm: 'Signature algorithm',
    serial_number: 'Serial number',
    protocol: 'Protocol',
    cipher: 'Cipher',
    alpn: 'Application protocol (ALPN)',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'tls.certificate-trust': {
      title: 'Sertifikat je pouzdan',
      limitations: [
        'Pouzdanost se ocenjuje prema korenskim sertifikatima koji dolaze uz Node.js (Mozillina lista). Veoma stari uređaji mogu imati manju listu.',
      ],
      outcomes: {
        trusted: {
          summary: (p) => `Pregledači veruju sertifikatu. Izdao ga je ${str(p, 'issuer')}.`,
        },
        'see-validity': {
          summary: 'Sertifikat je van perioda važenja. Datumi su u proveri „Ističe sertifikat”.',
        },
        'self-signed': {
          summary:
            'Sertifikat je samopotpisan, pa mu nijedan pregledač ne veruje. Posetioci vide bezbednosno upozorenje preko cele strane.',
          action:
            'Zamenite ga sertifikatom javnog sertifikacionog tela. Let’s Encrypt ih izdaje besplatno, a većina hosting panela to radi automatski.',
        },
        revoked: {
          summary: 'Sertifikaciono telo je opozvalo ovaj sertifikat.',
          action: 'Instalirajte novoizdati sertifikat.',
        },
        'incomplete-chain': {
          summary:
            'Server šalje sertifikat bez posredničkog (intermediate) sertifikata koji ga povezuje sa pouzdanim korenom. Pregledači na računaru to često sami poprave; mnogi telefoni, aplikacije, klijenti za plaćanje i API, kao i crawleri, ne uspevaju.',
          action:
            'Podesite server sa kompletnim lancem koji daje sertifikaciono telo (često fullchain.pem ili „certificate bundle”), a ne samo sa sertifikatom.',
        },
        'untrusted-issuer': {
          summary: (p) =>
            `Lanac sertifikata se završava kod izdavaoca kome pregledači ne veruju (${str(p, 'issuer')}).`,
          action: 'Koristite sertifikat javno priznatog sertifikacionog tela.',
        },
        untrusted: {
          summary: (p) =>
            `Sertifikat nije mogao da se proveri (${str(p, 'error')}). Pregledači će prikazati bezbednosno upozorenje.`,
          action: 'Ponovo instalirajte ispravan sertifikat sa kompletnim lancem.',
        },
        'handshake-failed': {
          summary: (p) =>
            `${str(p, 'hostname')} prihvata veze na portu 443, ali bezbedno povezivanje ne uspeva, pa pregledači ne mogu da otvore HTTPS sajt.`,
          action:
            'Proverite da je za ovo ime instaliran sertifikat i da server podržava TLS 1.2 ili 1.3.',
        },
        'no-https': {
          summary: (p) =>
            `Na portu 443 ništa ne odgovara za ${str(p, 'hostname')}, pa sajt nema HTTPS verziju.`,
          action: 'Uključite HTTPS. Većina hostinga može automatski da izda besplatan sertifikat.',
        },
        ...deferredSr,
      },
    },
    'tls.hostname': {
      title: 'Sertifikat odgovara adresi',
      outcomes: {
        covered: { summary: (p) => `Sertifikat važi za ${str(p, 'hostname')}.` },
        mismatch: {
          summary: (p) =>
            `Sertifikat ne važi za ${str(p, 'hostname')}; pokriva ${str(p, 'names') || 'druga imena'}. Pregledači prikazuju bezbednosno upozorenje.`,
          action: (p) =>
            `Izdajte sertifikat koji uključuje ${str(p, 'hostname')} ili proverite da server za ovo ime bira pravi sertifikat.`,
        },
        ...deferredSr,
      },
    },
    'tls.expiry': {
      title: 'Ističe sertifikat',
      outcomes: {
        valid: {
          summary: (p) =>
            `Sertifikat važi do ${formatDate(str(p, 'notAfter'), 'sr')} (još ${timeLeftSr(p)}).`,
        },
        'expires-soon': {
          summary: (p) =>
            `Sertifikat ističe ${formatDate(str(p, 'notAfter'), 'sr')}, za ${timeLeftSr(p)}. Automatsko obnavljanje se obično dešava ranije, pa možda ne radi.`,
          action: 'Proverite da li automatsko obnavljanje radi ili obnovite sertifikat odmah.',
        },
        'expires-very-soon': {
          summary: (p) =>
            `Sertifikat ističe za ${timeLeftSr(p)}. Posle toga posetioci vide bezbednosno upozorenje.`,
          action: 'Obnovite sertifikat odmah i proverite zašto automatsko obnavljanje nije uspelo.',
        },
        expired: {
          summary: (p) =>
            `Sertifikat je istekao ${formatDate(str(p, 'notAfter'), 'sr')}. Posetioci umesto sajta vide bezbednosno upozorenje.`,
          action: 'Obnovite sertifikat odmah.',
        },
        'not-yet-valid': {
          summary: (p) =>
            `Sertifikat važi tek od ${formatDate(str(p, 'notBefore'), 'sr')}. Do tada ga pregledači odbijaju.`,
          action: 'Proverite sat na serveru i instalirajte sertifikat koji važi sada.',
        },
        ...deferredSr,
      },
    },
    'tls.certificate-details': {
      title: 'Ključ i potpis sertifikata',
      outcomes: {
        ok: {
          summary: (p) => `Sertifikat koristi ${str(p, 'key')} ključ i savremen algoritam potpisa.`,
        },
        'weak-key': {
          summary: (p) =>
            `Sertifikat koristi ${str(p, 'key')} ključ, koji je prekratak da bi se smatrao bezbednim.`,
          action: 'Izdajte novi sertifikat sa RSA ključem od najmanje 2048 bita ili ECDSA ključem.',
        },
        'weak-signature': {
          summary: (p) =>
            `Sertifikat je potpisan algoritmom ${str(p, 'signature')}, koji pregledači više ne prihvataju.`,
          action:
            'Izdajte novi sertifikat; današnja sertifikaciona tela potpisuju sa SHA-256 ili jačim.',
        },
        ...deferredSr,
      },
    },
    'tls.protocol': {
      title: 'Verzija TLS-a',
      limitations: [
        'Prikazana je verzija dogovorena sa klijentom koji podržava TLS 1.2 i 1.3. Da li server prihvata i starije verzije nije testirano.',
      ],
      outcomes: {
        modern: { summary: (p) => `Veza koristi ${str(p, 'protocol')}.` },
        legacy: {
          summary: (p) =>
            `Veza koristi ${str(p, 'protocol')}, zastarelu verziju koju današnji pregledači odbijaju.`,
          action: 'Uključite TLS 1.2 i 1.3 na serveru.',
        },
        unknown: { summary: 'Verzija TLS-a nije mogla da se utvrdi.' },
        ...deferredSr,
      },
    },
  },
  labels: {
    subject: 'Subjekat',
    issuer: 'Izdavalac',
    not_before: 'Važi od',
    not_after: 'Važi do',
    subject_alt_names: 'Pokrivena imena',
    fingerprint_sha256: 'SHA-256 otisak',
    chain: 'Sertifikati koje server šalje',
    verification_error: 'Greška provere',
    public_key: 'Javni ključ',
    signature_algorithm: 'Algoritam potpisa',
    serial_number: 'Serijski broj',
    protocol: 'Protokol',
    cipher: 'Šifra',
    alpn: 'Aplikacioni protokol (ALPN)',
  },
};
