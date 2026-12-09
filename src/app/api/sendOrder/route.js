import nodemailer from "nodemailer";
import { NextResponse } from "next/server";

const { TENANT_ID, CLIENT_ID, CLIENT_SECRET, EMAIL_USER, EMAIL_PASS } =
  process.env;

// Graph bruges, når TENANT_ID, CLIENT_ID og CLIENT_SECRET er sat i Vercel.
// Ellers sendes der via SMTP med adgangskode (EMAIL_PASS) som hidtil.
const useGraph = Boolean(TENANT_ID && CLIENT_ID && CLIENT_SECRET);

async function getGraphToken() {
  const res = await fetch(
    `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`,
    {
      method: "POST",
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
    },
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      `Kunne ikke hente token: ${data.error} – ${data.error_description}`,
    );
  }
  return data.access_token;
}

async function sendWithGraph(token, { to, subject, html }) {
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${EMAIL_USER}/sendMail`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          subject,
          body: { contentType: "HTML", content: html },
          toRecipients: [{ emailAddress: { address: to } }],
        },
        saveToSentItems: true,
      }),
    },
  );
  if (!res.ok) {
    throw new Error(
      `Graph sendMail fejlede (${res.status}): ${await res.text()}`,
    );
  }
}

// Returnerer en funktion, der sender én mail – via Graph eller SMTP.
async function createSender() {
  if (useGraph) {
    const token = await getGraphToken();
    return (mail) => sendWithGraph(token, mail);
  }

  const transporter = nodemailer.createTransport({
    host: "smtp.office365.com",
    port: 587,
    secure: false,
    auth: { user: EMAIL_USER, pass: EMAIL_PASS },
  });
  return (mail) => transporter.sendMail({ from: EMAIL_USER, ...mail });
}

export async function POST(req) {
  const body = await req.json();
  const {
    companyName,
    email,
    customerNumber,
    referenceNumber,
    phoneNumber,
    contactName,
    address,
    postalCode,
    city,
    terms,
    comments,
    ...products
  } = body;

  try {
    const send = await createSender();

    const regularProductRows = Object.entries(products)
      .filter(([key]) => !key.includes("Afhentning"))
      .map(
        ([key, value]) =>
          `<tr>
             <td style="padding: 8px; border: 1px solid #ddd;">${key}</td>
             <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${value}</td>
           </tr>`,
      )
      .join("");

    const html = `
        <p>Firmanavn: <strong>${companyName}</strong></p>
        <p>Email: <strong>${email}</strong></p>
        <p>Kundenummer: <strong>${customerNumber}</strong></p>
        <p>Reference nummer: <strong>${
          referenceNumber || "Ikke angivet"
        }</strong></p>
        <p>Telefonnummer: <strong>${phoneNumber}</strong></p>
        <p>Kontakt person: <strong>${contactName || "Ikke angivet"}</strong></p>
        <p>Leveringsadresse: <strong>${address}</strong></p>
        <p>Postnummer: <strong>${postalCode}</strong></p>
        <p>By: <strong>${city}</strong></p>
        <p>Kommentarer: <strong>${comments || "Ingen kommentarer"}</strong></p>
        <p><strong>Bestilling:</strong></p>
        <table style="border-collapse: collapse; width: 100%; font-family: Arial, sans-serif;">
          <thead>
            <tr>
              <th style="padding: 8px; border: 1px solid #ddd; background-color: #f4f4f4;">Flaske</th>
              <th style="padding: 8px; border: 1px solid #ddd; background-color: #f4f4f4;">Antal</th>
            </tr>
          </thead>
          <tbody>
            ${regularProductRows}
          </tbody>
        </table>
      `;

    await send({
      to: "bestilling@kosan-albertslund.dk",
      subject: `Ny gasbestilling fra ${companyName}`,
      html,
    });

    // Ordren er modtaget nu. Fejler bekræftelsen til kunden, logges det,
    // men kunden får stadig succesbeskeden, så de ikke bestiller igen.
    try {
      await send({
        to: email,
        subject: `Bekræftelse af din bestilling hos Kosan Gascenter København og Nordsjælland`,
        html,
      });
    } catch (confirmationError) {
      console.error("Bekræftelsesmail til kunden fejlede:", confirmationError);
    }

    return NextResponse.json(
      { message: "Bestillingen er sendt! Tak for din ordre." },
      { status: 200 },
    );
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { message: "Ups! Noget gik galt. Prøv igen eller kontakt os for hjælp." },
      { status: 500 },
    );
  }
}
