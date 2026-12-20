#!/usr/bin/env python3
"""Product-flow PDFs: what each step is, what is filled in, and what is required."""

from pathlib import Path

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    HRFlowable,
)

OUT = Path(__file__).resolve().parent
BRUN = HexColor("#1A3C2A")
CHALK = HexColor("#FAF7F2")
GREEN = HexColor("#8CC63E")
INK = HexColor("#1A1A1A")
MUTED = HexColor("#5C5C5E")
LINE = HexColor("#E8E4DE")
PAGE_W, PAGE_H = A4
USABLE = PAGE_W - 32 * mm


def styles():
    return {
        "kicker": ParagraphStyle("kicker", fontName="Helvetica", fontSize=8, leading=11, textColor=MUTED),
        "title": ParagraphStyle("title", fontName="Helvetica-Bold", fontSize=18, leading=22, textColor=BRUN, spaceAfter=4),
        "what": ParagraphStyle("what", fontName="Helvetica", fontSize=10, leading=14, textColor=INK, spaceAfter=6),
        "h": ParagraphStyle("h", fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=BRUN, spaceBefore=8, spaceAfter=4),
        "body": ParagraphStyle("body", fontName="Helvetica", fontSize=9, leading=12, textColor=INK),
        "cell": ParagraphStyle("cell", fontName="Helvetica", fontSize=8, leading=11, textColor=INK),
        "cell_b": ParagraphStyle("cell_b", fontName="Helvetica-Bold", fontSize=8, leading=11, textColor=white),
        "note": ParagraphStyle("note", fontName="Helvetica-Oblique", fontSize=8, leading=11, textColor=MUTED, spaceBefore=6),
    }


S = styles()


def P(text, style="cell"):
    return Paragraph(text, S[style])


def grid(headers, rows, widths):
    data = [[P(h, "cell_b") for h in headers]] + [[P(c) for c in row] for row in rows]
    table = Table(data, colWidths=widths, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), BRUN),
                ("BACKGROUND", (0, 1), (-1, -1), white),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [white, CHALK]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("GRID", (0, 0), (-1, -1), 0.3, LINE),
            ]
        )
    )
    return table


def fields(rows):
    name, req, rest = 48 * mm, 28 * mm, USABLE - 76 * mm
    return grid(["What you enter", "Required", "What it is"], rows, [name, req, rest])


def paint(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(BRUN)
    canvas.rect(0, PAGE_H - 16 * mm, PAGE_W, 16 * mm, fill=1, stroke=0)
    canvas.setFillColor(GREEN)
    canvas.rect(0, PAGE_H - 17.2 * mm, PAGE_W, 1.2 * mm, fill=1, stroke=0)
    canvas.setFillColor(white)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(16 * mm, PAGE_H - 10 * mm, "KriSHE Carbon")
    canvas.drawRightString(PAGE_W - 16 * mm, PAGE_H - 10 * mm, "Product flow")
    canvas.setFillColor(MUTED)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(16 * mm, 8 * mm, doc.title)
    canvas.drawRightString(PAGE_W - 16 * mm, 8 * mm, str(doc.page))
    canvas.restoreState()


def build(filename, title, story):
    path = OUT / filename
    doc = SimpleDocTemplate(
        str(path),
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=22 * mm,
        bottomMargin=16 * mm,
        title=title,
        author="KriSHE Carbon",
    )
    doc.build(story, onFirstPage=paint, onLaterPages=paint)


def opener(section, name, what):
    return [
        P(section.upper(), "kicker"),
        Paragraph(name, S["title"]),
        Paragraph(what, S["what"]),
        HRFlowable(width="100%", thickness=0.4, color=LINE, spaceBefore=1, spaceAfter=4),
    ]


DOCS = []


def add(filename, title, story):
    DOCS.append((filename, title, story))


add(
    "01-zones.pdf",
    "Zones",
    opener(
        "Places",
        "Zones",
        "A zone is the operating area. Choosing CSI or Rainbow here decides how kiln runs and mixing are recorded later.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Zone name", "Yes", "The name of the area."],
                ["Registry", "Yes", "CSI or Rainbow."],
                ["Contact name, email, mobile", "Yes", "The person for this zone."],
                ["Location", "Yes", "Where the zone is."],
                ["Affiliation", "Yes", "How this zone is affiliated."],
                ["At least one project site", "Yes", "Each site needs a name, a drawn boundary, a location, a site manager (name, email, mobile), and affiliation."],
                ["Supervisors", "No", "People assigned to this zone. Can be added later."],
                ["Clusters", "No", "Which clusters sit in this zone. Can be linked later."],
            ]
        ),
        Paragraph("A kiln, a feedstock, a biomass drop, a kiln run, a training, and an inspection all belong to a zone.", S["note"]),
    ],
)

add(
    "02-clusters.pdf",
    "Clusters",
    opener(
        "Places",
        "Clusters",
        "A cluster is the set of villages a field person works in. The village chosen on a farmer form comes from this list.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Cluster name", "Yes", "The name of the group."],
                ["Villages", "Yes", "Each village needs a name, mandal or block, district, and state."],
                ["Supervisors", "No", "Who covers this cluster."],
                ["Climapreneurs", "No", "Who onboards farmers in this cluster."],
                ["Zone", "No", "Which zone this cluster belongs to. The zone carries CSI or Rainbow."],
            ]
        ),
        Paragraph("A farmer is tied to one cluster and one of its villages. That is what decides who can see the farmer.", S["note"]),
    ],
)

add(
    "03-partners.pdf",
    "Partners",
    opener(
        "Places",
        "Partners",
        "A partner is an organisation we work with. It is its own record. It is not tied to a farmer, a kiln, or a zone.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Organisation name", "Yes", "Who the partner is."],
                ["Base location", "Yes", "Where they are based."],
                ["Farmer base", "Yes", "The farmer base they work with."],
                ["States of operation", "Yes", "Where they operate."],
                ["Crop types", "Yes", "Crops they work with."],
                ["Bank account", "Yes", "Account holder, account number, IFSC, bank name, branch, and branch address."],
                ["PAN card and MoU", "Yes, for a new partner", "Both documents. Not asked again when you only edit the partner."],
            ]
        ),
    ],
)

add(
    "04-kilns.pdf",
    "Kilns",
    opener(
        "Places",
        "Kilns",
        "A kontikki is a kiln. Biomass, kiln runs, mixing, bags, and application later point at this kiln.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Kiln code", "Yes", "The kiln's own code."],
                ["Zone", "Yes", "The zone this kiln belongs to."],
                ["Top diameter, bottom diameter, depth", "Yes", "The kiln dimensions."],
                ["Top-view photo", "Yes", "At least one."],
                ["Bottom-view photo", "Yes", "At least one."],
                ["Design document", "Yes", "The kiln design file."],
                ["Hardware module ID", "Yes on a Rainbow zone", "The sensor on this kiln. Optional on a CSI-only zone."],
                ["Site", "No", "Which site inside the zone."],
                ["Operators", "No", "Optional leftover kiln links. Climapreneurs on clusters in the zone can run every kiln there."],
            ]
        ),
    ],
)

add(
    "05-people.pdf",
    "People",
    opener(
        "People",
        "People",
        "Everyone who signs in is a person with a role. The role decides whether they use the phone, the portal, or both. A climapreneur and a supervisor are the same kind of account, assigned to a cluster.",
    )
    + [
        Paragraph("What you submit for a new person", S["h"]),
        fields(
            [
                ["First name and last name", "Yes", "How they appear on records they capture."],
                ["Email or mobile", "Yes", "At least one. A setup email needs an email address."],
                ["Role", "Yes", "Admin, manager, supervisor, climapreneur, or a portal-only role."],
                ["Password", "Only if you set one", "At least 8 characters, with upper and lower case, a number, and a symbol. Otherwise they get a setup email."],
            ]
        ),
        Paragraph("How they attach to the work", S["h"]),
        fields(
            [
                ["Climapreneur on a cluster", "When they work in the field", "They can onboard farmers in that cluster's villages. The cluster sits in a zone, and they can run every kontikki in that zone, including kilns added to a production batch later."],
                ["Supervisor on a cluster or a zone", "When they review", "They cover that cluster or zone. A soil sample can be sent to a named supervisor. They do not start kiln runs."],
                ["Operator on a kiln", "When they run that kiln", "Optional leftover link. Zone access comes from the cluster, not from this kiln row."],
                ["Bank account", "For a climapreneur who is paid", "Account details used by Payments. Entered on the climapreneur, not on every field form."],
            ]
        ),
    ],
)

add(
    "06-farmers.pdf",
    "Farmers",
    opener(
        "Farmer",
        "Farmers",
        "The person and their landholding. A plot, a consent, and a soil sample all come after this, and they all point at this farmer.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Full name", "Yes", "The farmer."],
                ["Mobile number", "Yes", "A 10-digit Indian mobile."],
                ["Village", "Yes", "Chosen from the villages on the signed-in person's cluster."],
                ["GPS location", "Yes", "Current location or a point on the map."],
                ["Postal address", "Yes", "Taken from that location."],
                ["Total land size", "Yes", "Acres. Crop areas cannot add up to more than this."],
                ["At least one crop", "Yes", "Crop name and area in acres. If the crop is not in the list, a biomass estimate in tonnes per acre is also required."],
                ["Sowing and harvest dates", "No", "If both are filled, harvest must be after sowing."],
                ["Interested in biochar", "No", "Yes or no."],
                ["Prior biochar experience", "No", "If yes, the acres they have already used for biochar are required."],
                ["Portrait", "Yes for Rainbow", "Required when the cluster is on a Rainbow producer. Otherwise optional."],
            ]
        ),
        Paragraph("The farmer must be saved before a plot, a consent, or a soil sample for that farmer.", S["note"]),
    ],
)

add(
    "07-farm-plots.pdf",
    "Farm plots",
    opener(
        "Farmer",
        "Farm plots",
        "One mapped plot on a farmer who is already saved. Soil samples and biomass collection can only use a plot that has a boundary.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Farmer", "Yes", "Picked from farmers already on the phone."],
                ["Boundary", "Yes", "Drawn on the map. At least three points."],
                ["Area", "Yes", "Acres. Must match the area of the shape you drew."],
                ["Farm photo", "Yes", "At least one. Up to five."],
                ["Water source", "Yes", "At least one. If you pick Other, write what it is."],
                ["Sowing date and harvest date", "Yes", "Harvest must be after sowing."],
                ["Ownership", "Yes", "If the plot is leased, the lease end date is required."],
                ["Crop", "No", "If you pick Other, write the crop name."],
                ["Crop photos", "No", "Up to five."],
                ["Land document", "No", "A photo or file of the land paper."],
            ]
        ),
    ],
)

add(
    "08-consent.pdf",
    "Consent",
    opener(
        "Farmer",
        "Farmer consent",
        "The farmer's signed consent. It needs the farmer. It does not need a plot.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Farmer", "Yes", "Who is consenting."],
                ["At least one document photo", "Yes", "The signed consent."],
                ["Plots covered", "No", "Leave empty to cover every plot of this farmer."],
                ["Signed date", "No", "If you leave the end date empty, consent runs for one year from the signed date."],
                ["End date", "No", "When this consent stops being valid."],
                ["Notes", "No", "Anything else about the consent."],
            ]
        ),
    ],
)

add(
    "09-soil-samples.pdf",
    "Soil samples",
    opener(
        "Farmer",
        "Soil samples",
        "Soil taken inside a mapped plot. The farmer and the plot must already exist. Dig photos have to be taken inside that plot's boundary.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Farmer", "Yes", "Who the sample is for."],
                ["Plot", "Yes", "A plot that already has a boundary."],
                ["Sampling-point photos", "Yes", "At least 4 points. Each photo is tagged with GPS and must be inside the plot."],
                ["Mixed sample photo", "Yes", "After the soil from those points is mixed."],
                ["Info sheet photo", "Yes", "The filled-in sample sheet. This one may be taken outside the plot."],
                ["Last crop and next crop", "Yes", "What was harvested, and what will be sown next."],
                ["Supervisor", "No", "Who the sample is sent to."],
            ]
        ),
        Paragraph("Later, a supervisor accepts or rejects the sample. A lab report can be attached only after the sample exists.", S["note"]),
    ],
)

add(
    "10-feedstock.pdf",
    "Feedstock",
    opener(
        "Biochar",
        "Feedstock",
        "The material that will be pyrolysed. A feedstock belongs to one zone. A kiln run and a production batch pick it from this list.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Biomass type", "Yes", "What the material is. The name is filled from the type."],
                ["Zone", "Yes", "CSI or Rainbow on that zone changes which lab fields are asked."],
                ["Lab report", "Yes", "The lab file for this feedstock."],
                ["Lab submission date and lab analysis date", "Yes", "When the sample went to the lab, and when the lab reported."],
                ["Carbon content, H/C, methane compensation", "Yes on Rainbow", "Asked when the zone is Rainbow."],
            ]
        ),
    ],
)

add(
    "11-biomass-collection.pdf",
    "Biomass collection",
    opener(
        "Biochar",
        "Biomass collection",
        "Biomass loaded at one or more mapped plots and unloaded at a production site. The tractor number has to be readable in the loading photo.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Zone", "Yes", "The zone the load belongs to."],
                ["Production site", "Yes", "Where it is unloaded. A zone name is not a site."],
                ["At least one source plot", "Yes", "Each line is a farmer, a mapped plot, and the acres taken. Biomass in tonnes is optional on the line."],
                ["Loading photo", "Yes", "The loaded tractor, at the farm. The tractor number must be visible."],
                ["Unloading photo", "Yes", "The load at the production site."],
                ["Loaded time and unloaded time", "Yes", "When each photo was taken."],
                ["Kiln", "No", "The kiln this load is for, when you know it."],
            ]
        ),
    ],
)

add(
    "12-kiln-runs.pdf",
    "Kiln runs",
    opener(
        "Biochar",
        "Kiln runs",
        "One burn on one kiln. You complete it in sections. The zone of the kiln decides whether the run is recorded as CSI or as Rainbow. Mixing, bags, and application later point at this run.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Kiln", "Yes", "Which kontikki this burn is on."],
                ["Kiln photo", "Yes", "Info section."],
                ["Batch number", "Yes", "Info section."],
                ["Feedstock", "Yes", "Chosen from feedstocks. A photo of the feedstock is also required."],
                ["Source farm and plot", "When the biomass came from a farm", "Info section."],
                ["Five moisture readings", "Yes", "Each reading is a number and a photo of the meter."],
                ["Stage photos", "Yes", "One photo each for the start, the middle, the end, and quenching."],
                ["Sample", "Yes", "Scan the sample QR, photograph the QR, photograph the packet, and photograph the drum."],
                ["Biochar poured out", "When that step is part of the run", "A photo of the pour."],
            ]
        ),
        Paragraph("Temperature readings from the kiln's sensor show on Sensor data. They are not typed into this form.", S["note"]),
    ],
)

add(
    "13-production-batches.pdf",
    "Production batches",
    opener(
        "Biochar",
        "Production batches",
        "A Rainbow batch that groups a zone, its sites, its kilns, and one feedstock. Site samples, mixing, bags, and application can point at this batch. CSI zones do not use this step.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Zone", "Yes", "A Rainbow zone."],
                ["Sites", "Yes", "Which production sites are in this batch."],
                ["Kilns", "Yes", "Which kilns are in this batch. Climapreneurs on clusters in the zone can run every kiln added here."],
                ["Feedstock", "Yes", "The feedstock for the batch."],
                ["Kiln runs", "No", "Individual burns can be attached to the batch after they exist."],
            ]
        ),
    ],
)

add(
    "14-samples.pdf",
    "Samples",
    opener(
        "Biochar",
        "Samples",
        "Samples taken from a Rainbow production batch. A site sample comes first. The batch sample is built by scanning those site packets.",
    )
    + [
        Paragraph("Site composite sample", S["h"]),
        fields(
            [
                ["Production batch and site", "Yes", "Which batch, and which site on it."],
                ["Photo of the mixed pile", "Yes", "The pile at that site."],
                ["Photo of the QR on the packet", "Yes", "The sticker that later gets scanned into the batch sample."],
            ]
        ),
        Paragraph("Production batch sample", S["h"]),
        fields(
            [
                ["Every site QR", "Yes", "Scan each site packet from this batch once. A code from another batch is rejected."],
                ["A photo for each sample step", "Yes", "One photo per step."],
                ["Lab file", "When the report is attached", "JPEG, PNG, WebP, or PDF, with a file name and a time."],
            ]
        ),
        Paragraph("Leftover sample can be recorded onto a farmer. That needs the farmer and the batch the sample came from.", S["note"]),
    ],
)

add(
    "15-mixing.pdf",
    "Mixing",
    opener(
        "Biochar",
        "Mixing",
        "Biochar mixed with another material after a kiln run. The mix points at the kiln runs that went into it, and can point at packed bags.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["When mixing started", "Yes", "Date and time."],
                ["Material", "Yes", "Compost, biochar-based fertilizer, solid manure, or liquid manure."],
                ["Biochar photo", "Yes", "The biochar before mixing."],
                ["Other-material photo", "Yes", "The material it is mixed with."],
                ["Mixing photo", "Yes", "The mix itself."],
                ["Kiln runs", "Yes", "Which burns went into this mix."],
                ["Ratio", "Yes for a Rainbow soil mix", "Biochar must stay under half the mix by volume."],
                ["Farm", "No", "The farm, when the mix is for one."],
                ["Bag QR codes, kilograms, address", "Yes when this mix is a delivery", "Each bag QR, the biochar weight, and a delivery address. All kiln runs in one delivery must be from the same production batch."],
            ]
        ),
    ],
)

add(
    "16-packed-bags.pdf",
    "Packed bags",
    opener(
        "Biochar",
        "Packed bags",
        "One bag of biochar. Mixing, application, and transport find the bag by the QR you scan here.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["QR code", "Yes", "Scanned from the bag."],
                ["Production batch label", "Yes", "Which batch this bag belongs to."],
                ["Weight", "Yes", "Kilograms. Must be more than 0."],
                ["Photo of the QR", "Yes", "The code on the bag."],
                ["Photo of the packed bag", "Yes", "The sealed bag."],
                ["Photo of the weighing", "Yes", "The bag on the scale."],
                ["Kiln run", "No", "The burn this biochar came from, when you know it."],
            ]
        ),
    ],
)

add(
    "17-application.pdf",
    "Application",
    opener(
        "Biochar",
        "Application",
        "Biochar put onto a farmer's plot. The record points at the plot, and at the bags or the kiln runs that were applied.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["When it was applied", "Yes", "Date and time."],
                ["Photo or video", "Yes", "Of the application. A photo must be inside the farm and within 100 metres of where the biochar was applied."],
                ["Farmer and plot", "Yes", "A farmer who already has a mapped plot."],
                ["Area applied", "Yes", "Drawn on the plot."],
                ["Mixing entry", "Yes for a hub application", "The mix. The bags were already scanned at mixing."],
                ["Bag QR codes", "Yes when bags are scanned here", "Each code must be a bag that was packed."],
                ["Buyer name and contact", "No", "Who received it, when there is a buyer."],
                ["Comment", "No", "Anything else about this application."],
            ]
        ),
    ],
)

add(
    "18-store-and-transport.pdf",
    "Store and transport",
    opener(
        "Biochar",
        "On-site store and transport",
        "Where a pile is kept at the kiln, and when bags leave. These are saved while the phone is online.",
    )
    + [
        Paragraph("Storing a pile", S["h"]),
        fields(
            [
                ["Kiln", "Yes", "Which kiln the pile is stored at."],
                ["Photo of the pile", "Yes", "The stored biochar."],
                ["When it was stored", "Yes", "Date and time."],
                ["Kiln run", "No", "Which burn the pile came from."],
            ]
        ),
        Paragraph("Sending bags", S["h"]),
        fields(
            [
                ["Destination", "Yes", "Where the bags are going."],
                ["Departure time", "Yes", "When they left."],
                ["Bag QR codes", "Yes", "Each code must match a packed bag."],
                ["Photo", "No", "The load as it leaves."],
            ]
        ),
    ],
)

add(
    "19-trainings.pdf",
    "Trainings",
    opener(
        "Operations",
        "Trainings",
        "A training session held for one or more zones, with the files from that session.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Date and time", "Yes", "When the session was held. It cannot be in the future."],
                ["Trainer name", "Yes", "Who ran the session."],
                ["Location", "Yes", "A point on the map."],
                ["Zones", "Yes", "At least one zone the session covered."],
                ["Attendance file", "Yes", "The attendance document."],
                ["Photo", "Yes", "At least one photo from the session."],
                ["Training material and video", "No", "Extra files from the session."],
            ]
        ),
    ],
)

add(
    "20-online-trainings.pdf",
    "Online trainings",
    opener(
        "Operations",
        "Online trainings",
        "A training module made of videos. Staff create the module. Each person then has a progress mark per video.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Module name", "Yes", "The name of the training."],
                ["Language", "Yes", "Which language this module is in."],
                ["Each video", "Yes", "A heading, and a full link to the video."],
                ["Watched progress", "Recorded per person", "Which videos that person has finished. This is not typed on the module form."],
            ]
        ),
    ],
)

add(
    "21-inspections.pdf",
    "Inspections",
    opener(
        "Operations",
        "Inspections",
        "An inspection of a zone, with the files taken during it.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Zone", "Yes", "One zone."],
                ["Date and time", "Yes", "When the inspection happened."],
                ["Inspector name", "Yes", "Who carried it out."],
                ["Photo", "Yes", "At least one photo from the visit."],
                ["Report", "Yes", "One report file."],
                ["Video", "No", "Optional."],
            ]
        ),
    ],
)

add(
    "22-updates.pdf",
    "Updates",
    opener(
        "Operations",
        "Updates",
        "A message sent from the portal to everyone, to one role, or to one person. The phone shows it to the people it was sent to.",
    )
    + [
        Paragraph("What you submit", S["h"]),
        fields(
            [
                ["Title", "Yes", "The subject of the message."],
                ["Message", "Yes", "The text."],
                ["Who receives it", "Yes", "Everyone, one role, or one named person."],
            ]
        ),
        Paragraph("When someone opens it, that open is recorded against their name.", S["note"]),
    ],
)

add(
    "23-payments.pdf",
    "Payments",
    opener(
        "Payments",
        "Payments",
        "What a climapreneur or a supervisor under a cluster has earned, what they have been paid, and what is still owed. The earned amount is worked out from the field records. You only submit the rate and the payments.",
    )
    + [
        Paragraph("Rate card", S["h"]),
        fields(
            [
                ["Zones", "Yes", "Which zones this rate applies to."],
                ["Villages", "Yes", "Which villages this rate applies to."],
                ["Rates", "Yes", "The amounts on the card."],
            ]
        ),
        Paragraph("A payment you record", S["h"]),
        fields(
            [
                ["Who was paid", "Yes", "A climapreneur or a supervisor."],
                ["Amount", "Yes", "In rupees."],
                ["Date", "Yes", "When it was paid."],
                ["Proof", "Yes", "A screenshot, an invoice, or another proof of payment."],
                ["Note", "No", "Anything else about this payment."],
            ]
        ),
        Paragraph("The amount earned is calculated from biomass collections, kiln runs, mixing, application, and soil samples. Those stay on their own records.", S["note"]),
    ],
)

add(
    "24-verification.pdf",
    "Verification",
    opener(
        "Verification",
        "Verification reports",
        "A package for CSI or for Rainbow, built from records that already exist. Downloading it does not create a new kiln run or a new application.",
    )
    + [
        Paragraph("What the package is made from", S["h"]),
        fields(
            [
                ["Kiln runs", "Already submitted", "The burns, including feedstock and the sample taken on the run."],
                ["Application", "Already submitted", "Where the biochar was applied, and which burns it came from."],
                ["Feedstock", "Already submitted", "The material and its lab report."],
                ["Rainbow lab and measurements", "Added here", "Extra lab results, emissions, methane, pollutants, and soil temperature for a Rainbow estimate. CSI does not use these."],
            ]
        ),
    ],
)


def index_story():
    rows = [(name.replace(".pdf", ""), title) for name, title, _ in DOCS]
    return [
        P("START HERE", "kicker"),
        Paragraph("How the work fits together", S["title"]),
        Paragraph(
            "Each PDF is one step. It lists what you fill in and what is required. Read them in this order the first time.",
            S["what"],
        ),
        HRFlowable(width="100%", thickness=0.4, color=LINE, spaceBefore=1, spaceAfter=6),
        Paragraph("The order", S["h"]),
        Paragraph(
            "Set up a zone and choose CSI or Rainbow. Add clusters and their villages, then the kilns in that zone, and the people who work there. A partner organisation is separate from all of that.",
            S["body"],
        ),
        Spacer(1, 6),
        Paragraph(
            "On the phone, save the farmer first. Then the plot, the consent, and the soil sample. A soil sample needs a plot with a boundary.",
            S["body"],
        ),
        Spacer(1, 6),
        Paragraph(
            "Biochar starts with a feedstock and a biomass collection. Then a kiln run. On Rainbow, a production batch groups the sites and kilns, and samples are taken from it. Mixing, packed bags, and application point back at the kiln run and the bags. A pile can be stored at the kiln, and bags can be sent on.",
            S["body"],
        ),
        Spacer(1, 6),
        Paragraph(
            "Around that work: trainings, online trainings, inspections, and messages. Payments work out what is owed from the field records, and you record what was actually paid. Verification packages the kiln runs, the applications, and the feedstock for CSI or Rainbow.",
            S["body"],
        ),
        Paragraph("The PDFs", S["h"]),
        grid(["File", "Step"], rows, [62 * mm, USABLE - 62 * mm]),
    ]


def main():
    keep = {"00-start-here.pdf", "build_pdfs.py"}
    for old in OUT.glob("*.pdf"):
        old.unlink()
    build("00-start-here.pdf", "How the work fits together", index_story())
    for filename, title, story in DOCS:
        build(filename, title, story)
        keep.add(filename)
    print(f"Wrote {len(DOCS) + 1} PDFs")


if __name__ == "__main__":
    main()
