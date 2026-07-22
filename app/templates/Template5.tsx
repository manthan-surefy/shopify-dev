// @ts-nocheck
import React from "react";
import type { TemplateProps } from "../types/invoice";
import { calcTotals, formatCurrency, getContrastText, tint } from "../utils/invoice";
import A4Page from "../components/A4Page";

const Template5: React.FC<TemplateProps> = ({ data, color }) => {
  const { subtotal, discount, taxable, tax, shipping, total, taxRate } = calcTotals(data);
  const bandText = getContrastText(color);

  return (
    <A4Page className="flex flex-col rounded-2xl" style={{ fontFamily: "'Inter', sans-serif" }}>
      <div style={{ backgroundColor: color, height: 14 }} />

      <div className="px-12 pt-10 flex-1">
        <div className="flex justify-between items-start gap-6">
          <div
            className="w-24 h-24 rounded flex items-center justify-center text-xs text-gray-400 font-medium flex-shrink-0"
            style={{ backgroundColor: tint(color, 90), color }}
          >
            LOGO
          </div>
          <div className="text-right">
            <h1
              className="text-3xl font-bold text-gray-900"
              style={{ fontFamily: "'Sora', sans-serif" }}
            >
              Invoice
            </h1>
            <div className="mt-2 text-sm text-gray-500 space-y-0.5">
              <p className="font-semibold text-gray-800">{data.company.name || "Your Business Name"}</p>
              {data.gst && <p>Tax / Business No. {data.gst}</p>}
              {data.company.phone && <p>{data.company.phone}</p>}
              {data.company.email && <p>{data.company.email}</p>}
              {data.company.address && <p>{data.company.address}</p>}
            </div>
          </div>
        </div>

        <div className="flex justify-between items-start gap-6 mt-10 text-sm">
          <div>
            <p className="font-bold text-gray-900 uppercase tracking-wide text-xs mb-2">
              Bill to
            </p>
            <p className="text-gray-800">{data.customer.name || "Client's Name"}</p>
            {data.customer.address && (
              <p className="text-gray-500 max-w-[220px]">{data.customer.address}</p>
            )}
            <p className="text-gray-500">{data.customer.email}</p>
          </div>
          <div className="text-right space-y-0.5 text-gray-600">
            <p>
              <span className="text-gray-400">Invoice # </span>
              {data.invoiceNumber || "—"}
            </p>
            <p>
              <span className="text-gray-400">Date </span>
              {data.date}
            </p>
            {data.dueDate && (
              <p>
                <span className="text-gray-400">Due date </span>
                {data.dueDate}
              </p>
            )}
          </div>
        </div>

        <table className="w-full text-sm mt-8 border-collapse">
          <thead>
            <tr style={{ backgroundColor: color, color: bandText }}>
              <th className="text-left font-semibold py-2.5 px-3">Item / Service</th>
              <th className="text-center font-semibold py-2.5 px-3 w-20">Quantity</th>
              <th className="text-right font-semibold py-2.5 px-3 w-24">Price</th>
              <th className="text-right font-semibold py-2.5 px-3 w-28">Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item, i) => (
              <tr key={item.id} style={{ backgroundColor: i % 2 === 1 ? tint(color, 95) : "transparent" }}>
                <td className="py-2.5 px-3 text-gray-800">{item.title}</td>
                <td className="py-2.5 px-3 text-center text-gray-600">{item.qty}</td>
                <td className="py-2.5 px-3 text-right text-gray-600">
                  {formatCurrency(item.price)}
                </td>
                <td className="py-2.5 px-3 text-right text-gray-900 font-medium">
                  {formatCurrency(item.qty * item.price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-wrap justify-between gap-8 mt-8">
          <div className="max-w-[260px] text-xs text-gray-500">
            <p className="font-bold text-gray-900 uppercase tracking-wide text-xs mb-1.5">
              Payment instructions / terms
            </p>
            <p>
              {data.notes ||
                "Please make payment to the account details provided. Contact us with any questions."}
            </p>
          </div>

          <div className="w-64 space-y-1.5 text-sm">
            <div className="flex justify-between text-gray-500">
              <span>Subtotal</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>
            <div className="flex justify-between text-gray-500">
              <span>Discount</span>
              <span>-{formatCurrency(discount)}</span>
            </div>
            <div className="flex justify-between text-gray-500">
              <span>Subtotal less discount</span>
              <span>{formatCurrency(taxable)}</span>
            </div>
            <div className="flex justify-between text-gray-500">
              <span>Tax rate</span>
              <span>{Math.round(taxRate * 100)}%</span>
            </div>
            <div className="flex justify-between text-gray-500">
              <span>Total tax</span>
              <span>{formatCurrency(tax)}</span>
            </div>
            <div className="flex justify-between text-gray-500">
              <span>Shipping / handling</span>
              <span>{formatCurrency(shipping)}</span>
            </div>
            <div
              className="flex justify-between items-center mt-2 px-3 py-2.5 rounded font-bold text-base"
              style={{ backgroundColor: tint(color, 88), color }}
            >
              <span>Amount due</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="print:break-inside-avoid" style={{ backgroundColor: color, height: 22 }} />
    </A4Page>
  );
};

export default Template5;
