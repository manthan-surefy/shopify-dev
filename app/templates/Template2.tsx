// @ts-nocheck
import React from "react";
import type { TemplateProps } from "../types/invoice";
import { calcTotals, formatCurrency, getContrastText } from "../utils/invoice";
import A4Page from "../components/A4Page";

const WrenchIcon = ({ color }: { color: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2">
    <path
      d="M14.7 6.3a4 4 0 0 0-5.6 4.6L3 17l3 3 6.1-6.1a4 4 0 0 0 4.6-5.6l-2.5 2.5-2-2 2.5-2.5Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const Template2: React.FC<TemplateProps> = ({ data, color }) => {
  const { subtotal, discount, tax, total, taxRate } = calcTotals(data);
  const footerText = getContrastText(color);

  return (
    <A4Page className="flex flex-col  rounded-2xl" style={{ fontFamily: "'Inter', sans-serif" }}>
      <div className="px-12 pt-12 flex-1">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-4xl font-extrabold text-gray-900 tracking-tight">
              Invoice
            </h1>
            <p className="text-sm text-gray-400 mt-2">No. {data.invoiceNumber || "—"}</p>
          </div>
          <div className="text-right text-sm text-gray-500">
            <p>Date {data.date}</p>
            {data.dueDate && <p className="mt-0.5">Due {data.dueDate}</p>}
          </div>
        </div>

        <div className="h-1 w-full mt-6 mb-10 rounded-full" style={{ backgroundColor: color }} />

        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="font-semibold pb-3">Description</th>
              <th className="font-semibold pb-3 text-left w-24">Price</th>
              <th className="font-semibold pb-3 text-left w-24">Quantity</th>
              <th className="font-semibold pb-3 text-right w-28" style={{ color }}>
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id} className="border-t border-gray-100">
                <td className="py-3.5 text-gray-800">{item.title}</td>
                <td className="py-3.5 text-gray-600">{formatCurrency(item.price)}</td>
                <td className="py-3.5 text-gray-600">{item.qty}</td>
                <td className="py-3.5 text-right font-semibold" style={{ color }}>
                  {formatCurrency(item.qty * item.price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="h-px w-full mt-2" style={{ backgroundColor: color }} />

        <div className="flex justify-end mt-4">
          <div className="w-64 space-y-1.5 text-sm">
            <div className="flex justify-between text-gray-500">
              <span>Subtotal</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-gray-500">
                <span>Discount</span>
                <span>-{formatCurrency(discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-gray-500">
              <span>GST ({Math.round(taxRate * 100)}%)</span>
              <span>{formatCurrency(tax)}</span>
            </div>
            <div className="flex justify-between font-bold text-lg pt-1" style={{ color }}>
              <span>Total</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between gap-8 mt-16">
          <div>
            <p className="text-xs font-semibold tracking-wide text-gray-400 uppercase mb-1">
              Billed to
            </p>
            <p className="font-medium text-gray-900">{data.customer.name}</p>
            {data.customer.address && (
              <p className="text-sm text-gray-500 max-w-[220px]">{data.customer.address}</p>
            )}
            <p className="text-sm text-gray-500">{data.customer.email}</p>
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold tracking-wide text-gray-400 uppercase mb-1">
              Payment details
            </p>
            {data.gst && <p className="text-sm text-gray-700">Tax No: {data.gst}</p>}
            {data.dueDate && <p className="text-sm text-gray-700">Due: {data.dueDate}</p>}
            {data.notes && (
              <p className="text-sm text-gray-500 max-w-[220px] ml-auto mt-1">{data.notes}</p>
            )}
          </div>
        </div>
      </div>

      <div
        className="px-12 py-7 flex flex-wrap items-center justify-between gap-4 mt-10 print:break-inside-avoid"
        style={{ backgroundColor: color, color: footerText }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
            style={{ backgroundColor: footerText }}
          >
            <WrenchIcon color={color} />
          </div>
          <p className="font-bold text-lg">{data.company.name || "Your Company"}</p>
        </div>
        <div className="text-sm text-right opacity-95 space-y-0.5">
          {data.company.phone && <p>{data.company.phone}</p>}
          {data.company.address && <p>{data.company.address}</p>}
          {data.company.email && <p>{data.company.email}</p>}
        </div>
      </div>
    </A4Page>
  );
};

export default Template2;
