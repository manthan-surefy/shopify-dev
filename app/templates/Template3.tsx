// @ts-nocheck
import React from "react";
import type { TemplateProps } from "../types/invoice";
import { calcTotals, formatCurrency, getContrastText, initials } from "../utils/invoice";
import A4Page from "../components/A4Page";

const Template3: React.FC<TemplateProps> = ({ data, color }) => {
  const { subtotal, discount, tax, total, taxRate } = calcTotals(data);
  const headerText = getContrastText(color);

  return (
    <A4Page
      className="flex flex-col rounded-2xl px-14 py-14"
      style={{ fontFamily: "'Inter', sans-serif", backgroundColor: color + "0d" }}
    >
      <div className="flex justify-between items-start">
        <div
          className="w-20 h-20 rounded-full flex items-center justify-center font-bold text-sm tracking-wide"
          style={{ backgroundColor: color, color: headerText }}
        >
          {initials(data.company.name || "Logo")}
        </div>
        <div className="text-right text-sm text-gray-600">
          <p className="font-bold text-gray-900 uppercase tracking-wide text-xs mb-1">
            {data.company.name || "Your Company"}
          </p>
          {data.company.address && <p>{data.company.address}</p>}
          {data.company.email && <p>{data.company.email}</p>}
          {data.company.phone && <p>{data.company.phone}</p>}
        </div>
      </div>

      <div className="flex justify-between items-start mt-14 text-sm">
        <div>
          <p className="font-bold text-gray-900 uppercase tracking-wide text-xs mb-2">
            Bill to
          </p>
          <p className="text-gray-800">{data.customer.name}</p>
          {data.customer.address && <p className="text-gray-500 max-w-[220px]">{data.customer.address}</p>}
          <p className="text-gray-500">{data.customer.email}</p>
        </div>
        <div className="text-right">
          <p className="font-bold text-gray-900 uppercase tracking-wide text-xs mb-2">
            Invoice
          </p>
          <div className="space-y-0.5 text-gray-600">
            <p>
              <span className="text-gray-400">Invoice No: </span>
              {data.invoiceNumber || "—"}
            </p>
            <p>
              <span className="text-gray-400">Issue Date: </span>
              {data.date}
            </p>
            {data.dueDate && (
              <p>
                <span className="text-gray-400">Due Date: </span>
                {data.dueDate}
              </p>
            )}
          </div>
        </div>
      </div>

      <table className="w-full text-sm mt-10 border-collapse">
        <thead>
          <tr style={{ backgroundColor: color, color: headerText }}>
            <th className="text-left font-semibold py-2.5 px-3 first:rounded-l-sm">
              Description
            </th>
            <th className="text-center font-semibold py-2.5 px-3 w-20">Quantity</th>
            <th className="text-right font-semibold py-2.5 px-3 w-28">Unit Price</th>
            <th className="text-right font-semibold py-2.5 px-3 w-28 last:rounded-r-sm">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item) => (
            <tr key={item.id} className="border-b border-gray-300/60">
              <td className="py-3 px-3 text-gray-800">{item.title}</td>
              <td className="py-3 px-3 text-center text-gray-600">{item.qty}</td>
              <td className="py-3 px-3 text-right text-gray-600">
                {formatCurrency(item.price)}
              </td>
              <td className="py-3 px-3 text-right text-gray-900 font-medium">
                {formatCurrency(item.qty * item.price)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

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
          <div
            className="flex justify-between pt-2 mt-1 font-bold text-base text-gray-900"
            style={{ borderTop: `2px solid ${color}` }}
          >
            <span>Total</span>
            <span>{formatCurrency(total)}</span>
          </div>
        </div>
      </div>

      <div className="flex-1" />

      <div className="flex justify-between gap-8 text-xs text-gray-500 mt-10 pt-6 border-t border-gray-300/60 print:break-inside-avoid">
        <div className="max-w-[260px]">
          <p className="font-bold text-gray-900 uppercase tracking-wide mb-1.5">
            Terms &amp; conditions
          </p>
          <p>
            {data.notes ||
              "Please pay within 14 days of receiving this invoice. Contact us for any questions."}
          </p>
        </div>
        <div className="text-right max-w-[220px]">
          <p className="font-bold text-gray-900 uppercase tracking-wide mb-1.5">Contact</p>
          {data.company.website && <p>{data.company.website}</p>}
          {data.company.email && <p>{data.company.email}</p>}
          {data.company.phone && <p>{data.company.phone}</p>}
        </div>
      </div>
    </A4Page>
  );
};

export default Template3;
