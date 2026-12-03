"""Edge-case resumes: role, company, and location must survive the layouts people actually send.

Text cases are the shapes already seen in real uploads. The PDF case is the three-band page that used to
read "Open to relocation" as the job title: a sidebar, a date column, and the title beside the date.
"""

from app.services.resume_parse.deterministic import is_place_or_relocation, rules_extract
from app.services.resume_parse.extract_pdf import pdf_layout_text
from tests.test_resume_extract_pdf import _pdf


def _role(text: str) -> dict:
    return rules_extract(text)


def _jobs(text: str) -> list[tuple[str, str]]:
    return [(j["jobTitle"], j["company"]) for j in _role(text)["workExperiences"]]


def test_relocation_line_is_not_the_role():
    text = """Meera Iyer
Product Designer
Hyderabad, India · Open to relocation across India
meera.iyer@example.com | +91 90000 11111
WORK EXPERIENCE
Product Designer - Atlassian
Mar 2023 - Present
Designed the search workflow.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Product Designer"
    assert parsed["currentLocation"] == "Hyderabad, India"
    assert parsed["email"] == "meera.iyer@example.com"
    assert _jobs(text) == [("Product Designer", "Atlassian")]
    assert is_place_or_relocation("India · Open to relocation across India")
    assert not is_place_or_relocation("Product Designer")


def test_place_glued_in_front_of_the_title_is_removed():
    text = """Bharath Krishna Pachimatla
AI Engineer
Hyderabad, India
WORK EXPERIENCE
Mar 2026 across India AI Associate Engineer
- Present Techcitta Software Private Limited · Hyderabad, India
Built retrieval pipelines.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "AI Associate Engineer"
    job = parsed["workExperiences"][0]
    assert job["jobTitle"] == "AI Associate Engineer"
    assert job["company"] == "Techcitta Software Private Limited"
    assert "India" not in job["jobTitle"]


def test_date_and_title_on_separate_columns_keep_the_job_title():
    text = """Bharath Krishna Pachimatla
AI Engineer
LOCATION
Hyderabad, India · Open to relocation across India
WORK EXPERIENCE
Mar 2026 AI Associate Engineer
- Present Techcitta Software Private Limited · Hyderabad, India
Built RAG pipelines.
"""
    parsed = _role(text)
    assert parsed["fullName"] == "Bharath Krishna Pachimatla"
    assert parsed["currentRole"] == "AI Associate Engineer"
    assert parsed["currentLocation"] == "Hyderabad, India"
    assert _jobs(text) == [("AI Associate Engineer", "Techcitta Software Private Limited")]
    assert parsed["workExperiences"][0]["location"] == "Hyderabad, India"
    assert parsed["workExperiences"][0]["endDate"] == "Present"


def test_older_job_listed_first_does_not_become_the_current_role():
    text = """Suresh Babu Naidu
Civil Engineer
Visakhapatnam, Andhra Pradesh | suresh.naidu@example.com
EXPERIENCE
Site Engineer - L&T Construction
Feb 2018 - Dec 2022
Supervised RCC work for a tower.
Senior Site Engineer - Shapoorji Pallonji
Jan 2023 - Present
Managed a workforce.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Senior Site Engineer"
    assert _jobs(text) == [
        ("Senior Site Engineer", "Shapoorji Pallonji"),
        ("Site Engineer", "L&T Construction"),
    ]


def test_fresher_has_no_invented_job_or_role():
    text = """Anitha Reddy
Hyderabad, Telangana | anitha.reddy@gmail.com
CAREER OBJECTIVE
Final year student seeking a software developer role.
EDUCATION
B.Tech in Computer Science, JNTU Hyderabad, 2022 - 2026
SKILLS
Python, React, SQL
"""
    parsed = _role(text)
    assert parsed["fullName"] == "Anitha Reddy"
    assert parsed["currentRole"] == ""
    assert parsed["workExperiences"] == []
    assert parsed["email"] == "anitha.reddy@gmail.com"
    assert "Python" in parsed["skills"]


def test_internship_is_the_role_when_it_is_the_only_job():
    text = """Rohit Verma
rohit.verma@example.com
EXPERIENCE
Software Development Intern, Zenith Labs
Jun 2025 - Aug 2025
Built an admin dashboard.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Software Development Intern"
    assert parsed["workExperiences"][0]["employmentType"] == "Internship"
    assert _jobs(text) == [("Software Development Intern", "Zenith Labs")]


def test_title_at_company_drops_the_city():
    text = """Ananya Kulkarni
ananya@example.com
EXPERIENCE
Product Designer at Razorpay, Bengaluru
Jan 2022 - Present
Shipped the design system.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Product Designer"
    job = parsed["workExperiences"][0]
    assert job["company"] == "Razorpay"
    assert job["location"] == "Bengaluru"


def test_nurse_title_is_kept_exactly():
    text = """Priya DSouza
Registered Nurse
Goa, India | priya.dsouza@example.com
EXPERIENCE
Staff Nurse - Manipal Hospital
Apr 2019 - Present
Cared for patients in the ICU.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Staff Nurse"
    assert parsed["currentLocation"] == "Goa, India"
    assert _jobs(text) == [("Staff Nurse", "Manipal Hospital")]


def test_numeric_dates_and_pipes():
    text = """Divya Nair
divya.nair@example.org
WORK HISTORY
Senior QA Engineer | Quest Global | 07/2022 - Present
Wrote Cypress suites.
QA Engineer | UST Global | 03/2019 - 06/2022
Wrote Selenium suites.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Senior QA Engineer"
    assert _jobs(text) == [
        ("Senior QA Engineer", "Quest Global"),
        ("QA Engineer", "UST Global"),
    ]
    assert parsed["workExperiences"][0]["startDate"] == "Jul 2022"


def test_company_on_its_own_line_above_the_title():
    text = """Karthik Subramanian
Pune, Maharashtra | karthik.s@mail.com
EXPERIENCE
Tata Consultancy Services
Data Analyst Jan 2022 - Present
Built Power BI dashboards.
Wipro Technologies
Junior Analyst Jun 2020 - Dec 2021
Cleaned weekly sales data.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "Data Analyst"
    assert parsed["currentLocation"] == "Pune, Maharashtra"
    assert _jobs(text) == [
        ("Data Analyst", "Tata Consultancy Services"),
        ("Junior Analyst", "Wipro Technologies"),
    ]


def _placed(rows: list[list[tuple[int, str]]]) -> bytes:
    ops = []
    for i, row in enumerate(rows):
        y = 760 - i * 18
        for x, text in row:
            safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            ops.append(f"BT /F1 11 Tf 1 0 0 1 {x} {y} Tm ({safe}) Tj ET")
    return _pdf(stream="\n".join(ops).encode("latin-1"))


def test_flat_export_with_the_date_split_across_lines():
    text = (
        "HR Administrator          Summary     Runs payroll for a plant.          "
        "Experience      HR Administrator      Dec 2013      to      Current      Company Name      "
        "City , State      Prepares employee separation notices.      "
        "Marketing Associate      Mar 2012      to      Dec 2013      Northwind Traders      "
        "Designed marketing collateral."
    )
    parsed = _role(text)
    assert parsed["currentRole"] == "HR Administrator"
    assert _jobs(text) == [
        ("HR Administrator", "Company Name"),
        ("Marketing Associate", "Northwind Traders"),
    ]
    assert parsed["workExperiences"][0]["endDate"] == "Present"
    assert parsed["workExperiences"][1]["startDate"] == "Mar 2012"


def test_date_lines_before_the_title():
    text = """Asha Menon
asha.menon@example.com
EXPERIENCE
11/2008
to
08/2014
HR Generalist
Company Name
Prepares employee files.
06/2016
to
Current
Company Name
City
,
State
HR Executive
Writes job descriptions.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "HR Executive"
    assert _jobs(text) == [("HR Executive", "Company Name"), ("HR Generalist", "Company Name")]


def test_company_line_then_split_dates_then_title():
    text = """Asha Menon
asha.menon@example.com
EXPERIENCE
Company Name
January 2014
to
Current
HR Coordinator
Coordinates recruitment.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "HR Coordinator"
    assert _jobs(text) == [("HR Coordinator", "Company Name")]
    assert parsed["workExperiences"][0]["startDate"] == "Jan 2014"


def test_start_month_company_then_title():
    text = """Asha Menon
asha.menon@example.com
EXPERIENCE
July 2014
Company Name
HR Manager
Diagnosed the talent systems.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "HR Manager"
    assert parsed["workExperiences"][0]["company"] == "Company Name"
    assert parsed["workExperiences"][0]["endDate"] == "Present"


def test_title_then_city_noise_then_dates():
    text = """Asha Menon
asha.menon@example.com
EXPERIENCE
Animal Caretaker
June 2014
to
Current
City
,
State
Cared for the animals.
Freelance Graphic Designer
City
,
State
Company Name
/
Aug 2020
to
Current
Designed campaign pages.
"""
    parsed = _role(text)
    designer = next(j for j in parsed["workExperiences"] if j["jobTitle"] == "Freelance Graphic Designer")
    caretaker = next(j for j in parsed["workExperiences"] if j["jobTitle"] == "Animal Caretaker")
    assert designer["company"] == "Company Name"
    assert designer["endDate"] == "Present"
    assert caretaker["startDate"] == "Jun 2014"


def test_fullwidth_dash_and_pipes_still_find_the_job():
    text = """Asha Menon
asha.menon@example.com
EXPERIENCE
HR Representative
,
11/2008
－
02/2016
Company Name
HR Business Partner
|
Company Name
-
City
,
State
|
08/2020
-
Current
Advises managers.
"""
    parsed = _role(text)
    assert parsed["currentRole"] == "HR Business Partner"
    titles = [j["jobTitle"] for j in parsed["workExperiences"]]
    assert titles == ["HR Business Partner", "HR Representative"]


def test_a_job_title_is_not_stored_as_the_persons_name():
    text = """STAFF ACCOUNTANT
Summary
Keeps the ledger for a plant.
EXPERIENCE
Staff Accountant
Jan 2020
to
Current
Company Name
Closes the books each month.
"""
    parsed = _role(text)
    assert parsed["fullName"] == ""
    assert parsed["currentRole"] == "Staff Accountant"
    assert parsed["workExperiences"][0]["company"] == "Company Name"


def test_glued_title_and_junk_company_are_split():
    text = """Asha Menon
asha.menon@example.com
EXPERIENCE
Human Resource ManagerHendrickson Truck Suspension
Jan 2018
to
Current
Compaq computer corporation | 8 a.m.
Runs payroll.
"""
    parsed = _role(text)
    job = parsed["workExperiences"][0]
    assert job["jobTitle"] == "Human Resource Manager"
    assert job["company"].lower().startswith("compaq")
    assert "a.m" not in job["company"].lower()


def test_sidebar_date_column_pdf_keeps_the_title_with_the_job():
    """Sidebar | date | title. The date must not stick to 'Open to relocation'."""
    data = _placed([
        [(240, "Bharath Krishna"), (40, "CONTACT")],
        [(240, "Pachimatla"), (40, "PHONE")],
        [(40, "meera@example.com")],
        [(40, "LOCATION"), (240, "WORK EXPERIENCE")],
        [(40, "Hyderabad, India")],
        [(40, "Open to relocation"), (230, "Mar 2026"), (320, "AI Associate Engineer")],
        [(40, "across India"), (230, "- Present"), (320, "Techcitta Software Limited")],
        [(240, "Built RAG pipelines for document search.")],
    ])
    text = pdf_layout_text(data).text
    assert "Open to relocation" in text
    assert text.index("Open to relocation") < text.index("WORK EXPERIENCE")
    assert "Mar 2026 AI Associate Engineer" in text
    parsed = rules_extract(text)
    assert parsed["currentRole"] == "AI Associate Engineer"
    assert "relocat" not in parsed["currentRole"].lower()
    assert parsed["workExperiences"][0]["company"].startswith("Techcitta")
    assert parsed["currentLocation"] == "Hyderabad, India"


def test_city_glued_to_company_moves_to_location():
    """'Company City, Country' on the employer line: the city and country are the location, never part of the name."""
    from app.services.resume_parse.deterministic import place_tail

    assert place_tail("Acme Software Private Limited Hyderabad, India") == ("Acme Software Private Limited", "Hyderabad, India")
    assert place_tail("Tata Consultancy Services Navi Mumbai, India") == ("Tata Consultancy Services", "Navi Mumbai, India")
    # A name that ends in a city keeps it: too short, or the city follows "of".
    assert place_tail("Bank of Baroda, India") == ("Bank of Baroda", "India")
    assert place_tail("Infosys Limited, Hyderabad") == ("Infosys Limited", "Hyderabad")
