// @ts-nocheck
import React from "react";
import type { TemplateProps } from "../types/invoice";
import { calcTotals, formatCurrency, getContrastText, tint } from "../utils/invoice";
import A4Page from "../components/A4Page";

const Template4: React.FC<TemplateProps> = ({ data, color }) => {
  const { subtotal, discount, tax, total, taxRate } = calcTotals(data);
  const bandText = getContrastText(color);
  const wash = tint(color, 94);

  return (
    <A4Page
      className="flex flex-col rounded-2xl"
      style={{ fontFamily: "'Inter', sans-serif", backgroundColor: wash }}
    >
      <div
        className="px-12 py-8 flex items-center justify-between"
        style={{ backgroundColor: color, color: bandText }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-9 h-9 rounded-full flex items-center justify-center text-xl font-bold flex-shrink-0"
            style={{ backgroundColor: bandText, color }}
          >
            +
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            {(data.company.name || "Your Company").toUpperCase()}
          </h1>
        </div>
        <p
          className="text-2xl italic"
          style={{ fontFamily: "'Playfair Display', serif" }}
        >
          Invoice
        </p>
      </div>

      <div className="px-12 py-5 flex flex-wrap justify-between gap-4 text-xs text-gray-600 border-b" style={{ borderColor: tint(color, 80) }}>
        <div className="space-y-0.5">
          <p>Invoice #{data.invoiceNumber || "—"}</p>
          <p>Issue Date: {data.date}</p>
          {data.dueDate && <p>Due Date: {data.dueDate}</p>}
        </div>
        <div className="text-right space-y-0.5">
          <p className="font-semibold text-gray-700">Bill To: {data.customer.name}</p>
          {data.customer.address && <p>{data.customer.address}</p>}
          <p>{data.customer.email}</p>
        </div>
      </div>

      <div className="px-12 pt-8 flex-1">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr style={{ borderBottom: `2px solid ${color}` }}>
              <th className="text-left font-bold uppercase text-xs tracking-wide py-2" style={{ color }}>
                Product / Service
              </th>
              <th className="text-center font-bold uppercase text-xs tracking-wide py-2 w-16" style={{ color }}>
                Qty
              </th>
              <th className="text-right font-bold uppercase text-xs tracking-wide py-2 w-24" style={{ color }}>
                Price
              </th>
              <th className="text-right font-bold uppercase text-xs tracking-wide py-2 w-28" style={{ color }}>
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id} style={{ borderBottom: `1px solid ${tint(color, 82)}` }}>
                <td className="py-3 text-gray-800">{item.title}</td>
                <td className="py-3 text-center text-gray-600">{item.qty}</td>
                <td className="py-3 text-right text-gray-600">{formatCurrency(item.price)}</td>
                <td className="py-3 text-right font-medium text-gray-900">
                  {formatCurrency(item.qty * item.price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex justify-end mt-6">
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
              <span>Tax ({Math.round(taxRate * 100)}%)</span>
              <span>{formatCurrency(tax)}</span>
            </div>
            <div
              className="flex justify-between pt-2 mt-1 font-bold text-base"
              style={{ borderTop: `2px solid ${color}`, color }}
            >
              <span>Amount Due</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="px-12 pb-12 pt-8 text-center print:break-inside-avoid">
        <p className="text-sm italic text-gray-500">
          {data.notes || "It was great working with you!"}
        </p>
        <div className="h-px w-full my-4" style={{ backgroundColor: tint(color, 75) }} />
        <p className="text-xs font-semibold tracking-[0.2em] uppercase" style={{ color }}>
          {data.company.website || data.company.email || data.company.name}
        </p>
      </div>
    </A4Page>
  );
};

export default Template4;
