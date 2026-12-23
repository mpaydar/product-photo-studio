import { useMemo } from "react";
import type { SaleDetails } from "./plan";
import { qrCells, signDate, signHeadline, signHours, signWhere, tagSheets, type Arrow, type TagSize } from "./signs";

/** Sheets of price tags with cut lines. Each tag shows the short title and the seller's typed price, or a line. */
export function TagSheets({ items, size, offer, saleTitle }: {
  items: { key: string; title: string; price: string }[];
  size: TagSize;
  offer: boolean;
  saleTitle: string;
}) {
  const sheets = tagSheets(items, size);
  return (
    <>
      {sheets.map((tags, s) => (
        <section key={s} className={`sheet tag-sheet tags-${size}`} aria-label={`Tag sheet ${s + 1} of ${sheets.length}`}>
          {tags.map((t, i) => (
            <div key={t.key || `blank-${i}`} className="tag" data-tag={t.key ? "item" : "blank"}>
              {t.title && <p className="tag-title">{t.title}</p>}
              {t.price ? <p className="tag-price">{t.price}</p> : <p className="tag-price blank" aria-label="Price: blank line to write on">$____</p>}
              {offer && <p className="tag-offer">or make an offer</p>}
            </div>
          ))}
        </section>
      ))}
      <p className="no-print text-sm text-muted text-center">{saleTitle} · {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"} · cut along the dashed lines</p>
    </>
  );
}

const ARROW_TURN: Record<Arrow, number> = { right: 0, left: 180, straight: -90 };

function BigArrow({ arrow }: { arrow: Arrow }) {
  return (
    <svg className="sign-arrow" viewBox="0 0 100 100" role="img" aria-label={`Arrow pointing ${arrow === "straight" ? "straight ahead" : arrow}`}>
      <path d="M4 36h52V10l40 40-40 40V64H4z" fill="#000" transform={`rotate(${ARROW_TURN[arrow]} 50 50)`} />
    </svg>
  );
}

/** One yard sign, landscape: the headline, the day, the hours and a big arrow. Black on white, few words. */
export function YardSign({ details, headline, arrow }: { details: SaleDetails; headline: string; arrow: Arrow }) {
  const date = signDate(details.date);
  const hours = signHours(details);
  const where = signWhere(details);
  return (
    <section className={`sheet sign arrow-${arrow}`} aria-label="Yard sign">
      <h1 className={signHeadline(headline).length > 14 ? "long" : undefined}>{signHeadline(headline)}</h1>
      <div className="sign-body">
        <BigArrow arrow={arrow} />
        <div className="sign-facts">
          {date && <p className="sign-date">{date}</p>}
          {hours && <p className="sign-hours">{hours}</p>}
          {where.address && <p className="sign-where" data-sign="address">{where.address}</p>}
          {where.cross && <p className="sign-where" data-sign="cross">{where.cross}</p>}
        </div>
      </div>
    </section>
  );
}

/** The QR code, drawn in the page: the link never goes to a QR service. */
export function QrCode({ link }: { link: string }) {
  const cells = useMemo(() => qrCells(link), [link]);
  if (!cells) return null;
  const q = 4;
  return (
    <svg className="qr-code" role="img" aria-label="QR code of the link" viewBox={`0 0 ${cells.n + 2 * q} ${cells.n + 2 * q}`} shapeRendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff" />
      <path fill="#000" d={cells.dark.map(([x, y]) => `M${x + q} ${y + q}h1v1h-1z`).join("")} />
    </svg>
  );
}

/** The flyer's foot: the QR code on the dashed spot and the link as text beside it. No link, no foot. */
export function FlyerLink({ link }: { link: string }) {
  const text = link.trim();
  if (!text || !qrCells(text)) return null;
  return (
    <div className="foot">
      <div className="qr filled"><QrCode link={text} /></div>
      <p className="url"><small>More photos and details</small>{text}</p>
    </div>
  );
}
