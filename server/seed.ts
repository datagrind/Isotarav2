import type { Data, Ticket } from '../src/model.ts'

// Fictional workspace for an individual demo browser. Dates move with the first visit.
export function seed(): Data {
  const now = Date.now()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now)
  const ago = (hours: number) => new Date(now - hours * 3600000).toISOString()
  function month(offset: number) {
    const d = new Date(today.slice(0, 7) + '-01')
    d.setUTCMonth(d.getUTCMonth() + offset)
    return d.toISOString().slice(0, 7)
  }
  const properties = [
    ['Willow House', '1820 Willow St, Sacramento, CA'],
    ['Olive Court', '415 Olive Ave, Sacramento, CA'],
    ['Cedar Cottage', '92 Cedar Way, Davis, CA'],
    ['Magnolia Row', '720 26th St, Sacramento, CA'],
  ].map(([name, address], image) => ({ id: 'p' + image, name, address, image }))
  const people = [
    'Maya Bennett',
    'James Wilson',
    'Sofia Rivera',
    'Avery Brooks',
    'Jordan Lee',
    'Amelia Park',
    'Sam Ortiz',
    'Noah Carter',
    'Harper Ellis',
    'Leah Chen',
    'Theo Foster',
    '',
  ]
  const units = people.map((tenant, i) => ({
    id: 'u' + i,
    propertyId: 'p' + [0, 0, 1, 1, 1, 1, 2, 3, 3, 3, 3, 3][i],
    name: [
      'Unit A',
      'Unit B',
      'Unit 101',
      'Unit 102',
      'Unit 201',
      'Unit 202',
      'Main house',
      'Unit 1',
      'Unit 2',
      'Unit 3',
      'Unit 4',
      'Unit 5',
    ][i],
    tenant,
    rent: [2250, 2100, 1850, 1750, 1800, 1900, 2550, 1950, 1950, 2100, 1950, 0][i] * 100,
    start: tenant ? month([-11, -8, -11, -9, -4, -7, -11, -11, -6, -10, -2][i]) + '-01' : '',
    end: tenant ? month(i === 3 ? 1 : 6 + i) + '-01' : '',
    linked: !!tenant,
  }))
  const data: Data = {
    user: { name: 'Alex Morgan', email: 'alex@example.com', role: 'owner', demo: true },
    properties,
    units,
    expenses: [],
    payments: [],
    messages: [],
    tickets: [],
    disputes: [],
  }
  for (let n = -11; n <= 0; n++) {
    units.forEach((u, i) => {
      if (!u.tenant || u.start.slice(0, 7) > month(n) || (!n && (i === 3 || i === 9))) return
      // A few early receipts land in the previous calendar month.
      const early = (n === -4 && [2, 3].includes(i)) || (n === -2 && [1, 5].includes(i))
      const day = early ? month(n - 1) + '-28' : month(n) + '-0' + ((i % 3) + 1)
      const date = day > today ? today : day
      data.payments.push({
        id: 'pay' + n + '-' + i,
        unitId: u.id,
        date,
        month: month(n),
        amount: u.rent,
        method: i % 3 ? 'Bank transfer' : 'Check',
        note: '',
        created: new Date(Math.min(Date.parse(date + 'T19:00:00Z'), now)).toISOString(),
      })
    })
    const costs = [3680, 2240, 5350, 3350, 4700, 6500, 3760, 5930, 3820, 6920, 4080, 3250]
    const rows: [string, string, number][] = [
      ['Insurance', 'Portfolio policy installment', 980],
      ['Repairs', 'Exterior maintenance', costs[n + 11] - 1430],
      ['Utilities', 'Water and sewer', 450],
    ]
    rows.forEach(([category, note, dollars], i) => {
      const day = month(n) + ['-01', '-04', '-09'][i]
      data.expenses.push({
        category,
        note,
        amount: dollars * 100,
        id: 'exp' + n + '-' + i,
        propertyId: 'p' + ((12 + n + i) % 4),
        date: day > today ? today : day,
      })
    })
  }
  function ticket(
    i: number,
    title: string,
    description: string,
    priority: Ticket['priority'],
    status: Ticket['status'],
    hours: number,
    reply = '',
  ) {
    data.tickets.push({
      id: 't' + i,
      title,
      description,
      priority,
      status,
      unitId: units[i].id,
      propertyId: units[i].propertyId,
      author: people[i],
      created: ago(hours),
      updates: reply ? [{ author: data.user.name, text: reply, date: ago(hours - 2) }] : [],
    })
  }
  ticket(
    0,
    'Kitchen sink leaking',
    'Water is dripping inside the cabinet underneath the sink. I have a bucket under it for now.',
    'Urgent',
    'Open',
    2,
  )
  ticket(
    5,
    'Heating repair',
    'The thermostat turns on, but the vents only blow cold air.',
    'High',
    'In progress',
    38,
    'Service is scheduled for Thursday between 10 and noon.',
  )
  ticket(7, 'Porch light out', 'Could you replace the light by the front steps?', 'Normal', 'Open', 51)
  ticket(
    6,
    'Gate latch sticking',
    'The garden gate no longer closes properly.',
    'Normal',
    'Completed',
    152,
    'Replaced the latch and checked that the gate closes.',
  )
  function message(i: number, text: string, hours: number, owner = false, read = false) {
    data.messages.push({
      id: 'msg' + hours,
      unitId: units[i].id,
      text,
      author: owner ? data.user.name : people[i],
      role: owner ? 'owner' : 'tenant',
      read,
      created: ago(hours),
    })
  }
  message(
    0,
    'Hi Maya, I recorded your rent payment. You can find the receipt in your rent history.',
    14,
    true,
    true,
  )
  message(
    0,
    'Thank you! I also reported a leak under the sink. I’ll be home all afternoon if someone can come by.',
    1,
  )
  message(3, 'Hi Alex! Could we talk about renewing the lease for another year?', 6)
  message(5, 'Thursday works for the heating repair. Thank you!', 10, false, true)
  message(6, 'The gate is fixed and closes smoothly now. Thanks!', 127, false, true)
  return data
}
