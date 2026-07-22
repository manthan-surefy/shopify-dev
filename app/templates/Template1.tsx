// @ts-nocheck
import React from "react";
import type { TemplateProps } from "../types/invoice";
import { calcTotals, formatCurrency, getContrastText } from "../utils/invoice";
import A4Page from "../components/A4Page";

const LinkIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.5 1.5" strokeLinecap="round" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.5-1.5" strokeLinecap="round" />
  </svg>
);
const MailIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const PhoneIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" strokeLinejoin="round" />
  </svg>
);

const Template1: React.FC<TemplateProps> = ({ data, color }) => {
  const { subtotal, discount, tax, total, taxRate } = calcTotals(data);
  const bandText = getContrastText(color);

  return (
    <A4Page className="flex flex-col rounded-2xl" style={{  fontFamily: "'Inter', sans-serif" }}>
      <div
        className="px-12 pt-12 pb-9 text-center"
        style={{ backgroundColor: color, color: bandText }}
      >
        <h1
          className="text-6xl tracking-wide uppercase leading-none break-words"
          style={{ fontFamily: "'Bebas Neue', sans-serif" }}
        >
          {data.company.name || "Your Name"}
        </h1>
        {data.company.role && (
          <p className="mt-3 text-xs font-semibold tracking-[0.25em] uppercase opacity-90">
            {data.company.role}
          </p>
        )}
      </div>

      <div className="px-12 py-6 flex flex-wrap items-start justify-between gap-4 bg-gray-50">
        <div className="space-y-1.5 text-sm text-gray-700">
          {data.company.website && (
            <p className="flex items-center gap-2">
              <LinkIcon /> {data.company.website}
            </p>
          )}
          {data.company.email && (
            <p className="flex items-center gap-2">
              <MailIcon /> {data.company.email}
            </p>
          )}
          {data.company.phone && (
            <p className="flex items-center gap-2">
              <PhoneIcon /> {data.company.phone}
            </p>
          )}
        </div>
        <div className="text-right">
          <p className="text-xs font-bold tracking-wider text-gray-500 uppercase">
            Invoice number
          </p>
          <p className="text-sm font-semibold text-gray-900 mt-0.5">
            {data.invoiceNumber || "—"}
          </p>
          <p className="text-xs text-gray-400 mt-1">{data.date}</p>
        </div>
      </div>

      <div className="px-12 flex-1">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b-2 border-gray-900">
              <th className="text-left font-extrabold uppercase text-xs tracking-wide py-2.5">
                Service
              </th>
              <th className="text-center font-extrabold uppercase text-xs tracking-wide py-2.5 w-16">
                Qty
              </th>
              <th className="text-right font-extrabold uppercase text-xs tracking-wide py-2.5 w-24">
                Price
              </th>
              <th className="text-right font-extrabold uppercase text-xs tracking-wide py-2.5 w-28">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id} className="border-b border-gray-200 align-top">
                <td className="py-3.5 font-bold text-gray-900">{item.title}</td>
                <td className="py-3.5 text-center text-gray-600">{item.qty}</td>
                <td className="py-3.5 text-right text-gray-600">
                  {formatCurrency(item.price)}
                </td>
                <td className="py-3.5 text-right font-semibold text-gray-900">
                  {formatCurrency(item.qty * item.price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex justify-end mt-4">
          <div className="w-64 space-y-1.5">
            <div className="flex justify-between text-sm text-gray-500">
              <span>Subtotal</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-sm text-gray-500">
                <span>Discount</span>
                <span>-{formatCurrency(discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm text-gray-500">
              <span>GST ({Math.round(taxRate * 100)}%)</span>
              <span>{formatCurrency(tax)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t-2 border-gray-900 font-extrabold text-base text-gray-900">
              <span>Total</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="px-12 pb-12 pt-6 mt-4 print:break-inside-avoid">
        <p className="text-xs font-bold tracking-wider text-gray-400 uppercase mb-1">
          Billed to
        </p>
        <p className="font-semibold text-gray-900">{data.customer.name}</p>
        {data.customer.address && (
          <p className="text-sm text-gray-500">{data.customer.address}</p>
        )}
        <p className="text-sm text-gray-500">{data.customer.email}</p>
      </div>
    </A4Page>
  );
};

export default Template1;
