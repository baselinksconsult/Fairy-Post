const guests = [
  ["Serial Number", 14],
  ["Family / Invitation Number", 20],
  ["Guest Full Name", 32],
  ["Phone Number", 23],
  ["Email Address", 38],
  ["RSVP Status", 18],
  ["Adults Expected", 16],
  ["Children Expected", 17],
  ["Adults Checked In", 16],
  ["Children Checked In", 17],
  ["Total Checked In", 16, "total"],
  ["Names of Children Checked In", 42],
  ["First Check-in Date", 19, "date"],
  ["First Check-in Time (WAT)", 22, "time"],
  ["Last Admission Time (WAT)", 22, "time"],
  ["Check-in Status", 26],
];
const history = [
  ["Serial Number", 14],
  ["Family Number", 16],
  ["Guest Name", 32],
  ["Check-in Date", 19, "date"],
  ["Check-in Time (WAT)", 21, "time"],
  ["Adults Admitted", 17],
  ["Children Admitted", 17],
  ["Admission Type", 26],
];

// Shift once to WAT. Excel dates and times are timezone-free serial numbers.
const wat = (ms) => new Date(ms + 3600000).toISOString();
const time = (ms) => (ms == null ? "" : wat(ms).slice(11, 19));

function csvField(value) {
  let text = String(value);
  // Disarm spreadsheet formulas even after leading whitespace. Force padded
  // identifiers to text without using the ="..." formula trick.
  if (
    typeof value === "string" &&
    (/^[\s\p{Cf}]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]|^0\d+$/.test(text))
  )
    text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

const plum = "#6C2F78";
const heading = {
  backgroundColor: plum,
  textColor: "#FFFFFF",
  fontWeight: "bold",
  alignVertical: "center",
  wrap: true,
  height: 42,
};
function cell(value, index) {
  return {
    value,
    type: typeof value === "number" ? Number : String,
    alignVertical: "center",
    wrap: true,
    textColor: "#2B1F33",
    backgroundColor: index % 2 ? "#F3EBF2" : "#FFFDFC",
  };
}
function table(sheet, columns, rows) {
  const data = [columns.map(([value]) => ({ value, ...heading }))];
  for (const [index, row] of rows.entries()) {
    const cells = row.map((value, i) => {
      const item = cell(value, index);
      const kind = columns[i][2];
      if (kind === "date") {
        item.value = Date.parse(value) / 86400000 + 25569;
        item.type = Number;
        item.format = "dd mmm yyyy";
      } else if (value && kind === "time") {
        item.value = Date.parse("1970-01-01T" + value + "Z") / 86400000;
        item.type = Number;
        item.format = "hh:mm:ss";
      }
      if (kind === "total") {
        item.fontWeight = "bold";
        item.textColor = plum;
      }
      return item;
    });
    const lines = Math.max(
      ...row.map((v, i) => Math.ceil(String(v).length / (columns[i][1] - 4))),
    );
    cells[0].height = Math.max(25, lines * 16 + 6);
    data.push(cells);
  }
  return {
    sheet,
    data,
    orientation: "landscape",
    stickyRowsCount: 1,
    showGridLines: false,
    autoFilter: {
      from: { row: 1, column: 1 },
      to: { row: data.length, column: columns.length },
    },
    columns: columns.map(([, width]) => ({ width })),
  };
}

function summary({ families, totals }, date, invitation) {
  const entries = [
    [
      "Event name",
      [invitation.name, invitation.title].filter(Boolean).join(" · "),
    ],
    ["Event date", date],
    ["Report generated (WAT)", wat(Date.now()).slice(0, 19).replace("T", " ")],
    ["Total families checked in", families.length],
    ["Total adults checked in", totals.adults],
    ["Total children checked in", totals.children],
    ["Total individual attendees", totals.adults + totals.children],
  ];
  return {
    sheet: "Attendance Summary",
    stickyRowsCount: 1,
    showGridLines: false,
    columns: [{ width: 36 }, { width: 52 }],
    data: [
      [
        {
          value: "The Fairy Post   ·   Attendance Summary",
          ...heading,
          fontFamily: "Georgia",
          fontSize: 17,
          columnSpan: 2,
          align: "center",
        },
        null,
      ],
      ...entries.map(([label, value], i) => {
        const highlight =
          i === entries.length - 1 ? { backgroundColor: "#CDA6D6" } : {};
        return [
          {
            ...cell(label, i),
            fontWeight: "bold",
            height: i === 0 ? 48 : 34,
            ...highlight,
          },
          {
            ...cell(value, i),
            align: "center",
            ...highlight,
            ...(typeof value === "number" && {
              fontSize: 16,
              fontWeight: "bold",
              textColor: plum,
            }),
          },
        ];
      }),
    ],
  };
}

export async function attendanceFile(report, date, format, invitation) {
  const rows = report.families.map((f, i) => [
    i + 1,
    f.no,
    f.name,
    f.phone,
    f.email,
    f.reply,
    f.expectedA,
    f.expectedK,
    f.adults,
    f.children,
    f.adults + f.children,
    f.names,
    date,
    time(f.first),
    time(f.last),
    f.status,
  ]);
  if (format === "csv") {
    const lines = [guests.map(([title]) => title), ...rows];
    return (
      "\uFEFF" +
      lines.map((row) => row.map(csvField).join(",") + "\r\n").join("")
    );
  }
  const { default: writeExcelFile } =
    await import("write-excel-file/universal-single-thread");
  const events = report.history.map((e, i) => [
    i + 1,
    e.no,
    e.name,
    date,
    time(e.at),
    e.adults,
    e.children,
    e.type,
  ]);
  return writeExcelFile([
    summary(report, date, invitation),
    table("Checked-in Guests", guests, rows),
    table("Attendance History", history, events),
  ]).toArrayBuffer();
}
