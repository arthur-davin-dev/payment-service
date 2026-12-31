"use client";

import "@fontsource-variable/nunito-sans";
import { Download } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import type { Checkout } from "./payment";

const width = 1000;
const height = 1450;
const margin = height * 0.1;
const font = '"Nunito Sans Variable", sans-serif';

async function loadImage(src: string) {
  const image = new window.Image();
  image.src = src;
  await image.decode();
  return image;
}

// Draw once at print resolution so the screen and saved PNG show the same card.
async function renderCard(
  qr: string,
  receiver: string,
  amount: string,
  currency: string,
) {
  const [code, logo] = await Promise.all([
    loadImage(qr),
    loadImage("/khqr.svg"),
    document.fonts.load(`400 44px ${font}`, receiver),
    document.fonts.load(`700 94px ${font}`, amount),
  ]);
  const canvas = document.createElement("canvas");
  // Keep every QR module the same size in the exported PNG.
  // The API renders four quiet-zone modules at ten pixels each.
  const border = 40;
  const side = width - 2 * margin;
  const scale = ((code.width - 2 * border) * 2) / side;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);

  const header = height * 0.12;
  ctx.fillStyle = "#E1232E";
  ctx.fillRect(0, 0, width, header);
  ctx.beginPath();
  ctx.moveTo(width - 80, header - 1);
  ctx.lineTo(width, header - 1);
  ctx.lineTo(width, header + 80);
  ctx.fill();
  ctx.drawImage(logo, 390, header / 2 - 27.5, 220, 55);

  ctx.fillStyle = "#000";
  ctx.font = `400 ${height * 0.03}px ${font}`;
  ctx.fillText(receiver, margin, 292, width - 2 * margin);
  ctx.font = `700 ${height * 0.065}px ${font}`;
  const amountWidth = Math.min(ctx.measureText(amount).width, 575);
  ctx.fillText(amount, margin, 402, amountWidth);
  ctx.font = `500 ${height * 0.03}px ${font}`;
  ctx.fillText(currency, margin + amountWidth + 24, 387);
  ctx.fillStyle = "#aaa";
  for (let x = 0; x < width; x += 40) ctx.fillRect(x, 492, 14, 3);

  // The service PNG already includes a white border. Use the card's larger
  // white margins instead, keeping the first QR column aligned with the text.
  const top = (height + 492 - side) / 2;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    code,
    border,
    border,
    code.width - border * 2,
    code.height - border * 2,
    margin,
    top,
    side,
    side,
  );
  const center = top + side / 2;
  for (const [radius, color] of [
    [70, "white"],
    [59, "black"],
  ] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(width / 2, center, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "white";
  ctx.font = `800 72px ${font}`;
  ctx.fillText(currency === "KHR" ? "៛" : "$", width / 2, center + 4);
  return canvas.toDataURL("image/png");
}

export function KhqrCard({ qr, payment }: { qr: string; payment: Checkout }) {
  const { merchant_name, currency, id } = payment;
  const [png, setPng] = useState<string>();
  const [failed, setFailed] = useState(false);
  const digits = currency === "KHR" ? 0 : 2;
  const amount = Number(payment.amount).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  useEffect(() => {
    if (!merchant_name) return;
    let active = true;
    renderCard(qr, merchant_name, amount, currency)
      .then((url) => {
        if (active) setPng(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [qr, merchant_name, amount, currency]);
  if (!merchant_name || failed) {
    return (
      <>
        <p>
          {amount} {currency}
        </p>
        <Image
          className="qrimage"
          unoptimized
          width={500}
          height={500}
          alt="KHQR payment code"
          src={qr}
        />
        <a className="save-qr" href={qr} download={`KHQR-${id}.png`}>
          Download KHQR
        </a>
      </>
    );
  }
  if (!png) return <p role="status">Preparing KHQR card…</p>;
  return (
    <>
      <Image
        className="qrimage"
        unoptimized
        width={width}
        height={height}
        alt={`KHQR payment to ${merchant_name} for ${amount} ${currency}`}
        src={png}
      />
      <a className="save-qr" href={png} download={`KHQR-${id}.png`}>
        <Download size={16} />
        Download KHQR
      </a>
    </>
  );
}
