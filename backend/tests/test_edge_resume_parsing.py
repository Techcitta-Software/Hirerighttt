"""Comprehensive edge-case tests for resume parsing, extraction, skills, phones, and merge helpers."""

from datetime import date

import pytest

from app.services.resume_parse.deterministic import find_phones, rules_extract
from app.services.resume_parse.extract import MAX_RESUME_BYTES, UnsupportedResumeFile, extract_resume_file
from app.services.resume_parse.merge import apply_company_places
from app.services.resume_parse.skills_alias import normalize_skill_list


# ---------------------------------------------------------------------------
# 1. extract_resume_file edge cases
# ---------------------------------------------------------------------------


def test_extract_empty_file_raises_empty_file():
    with pytest.raises(UnsupportedResumeFile) as exc:
        extract_resume_file(b"", "resume.pdf")
    assert exc.value.code == "empty_file"
    assert exc.value.status == 400


def test_extract_over_2mb_raises_file_too_large():
    oversized = b"a" * (MAX_RESUME_BYTES + 1)
    with pytest.raises(UnsupportedResumeFile) as exc:
        extract_resume_file(oversized, "resume.txt")
    assert exc.value.code == "file_too_large"
    assert exc.value.status == 413


def test_extract_exact_2mb_limit_txt_succeeds():
    exact = b"Python Developer\n" + b"a" * (MAX_RESUME_BYTES - len(b"Python Developer\n"))
    res = extract_resume_file(exact, "resume.txt")
    assert res.kind == "txt"
    assert res.method == "txt"
    assert res.text.startswith("Python Developer")


@pytest.mark.parametrize(
    ("buf", "filename"),
    [
        (b"\x89PNG\r\n\x1a\n" + b"\x00" * 32, "scan.png"),
        (b"\xff\xd8\xff\xe0" + b"\x00" * 32, "photo.jpg"),
        (b"\xff\xd8\xff\xe1" + b"\x00" * 32, "photo.jpeg"),
        (b"not-magic-bytes-but-image-ext", "resume.PNG"),
        (b"not-magic-bytes-but-webp-ext", "resume.webp"),
    ],
)
def test_extract_image_resume_raises_image_resume(buf: bytes, filename: str):
    with pytest.raises(UnsupportedResumeFile) as exc:
        extract_resume_file(buf, filename)
    assert exc.value.code == "image_resume"
    assert exc.value.status == 415


@pytest.mark.parametrize(
    ("buf", "filename"),
    [
        (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 32, "legacy.doc"),
        (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 32, "misnamed.txt"),
        (b"plain content", "old_resume.DOC"),
    ],
)
def test_extract_legacy_doc_raises_doc_resume(buf: bytes, filename: str):
    with pytest.raises(UnsupportedResumeFile) as exc:
        extract_resume_file(buf, filename)
    assert exc.value.code == "doc_resume"
    assert exc.value.status == 415


@pytest.mark.parametrize(
    ("buf", "filename"),
    [
        (bytes(range(1, 32)) * 8, "unknown.bin"),
        (b"\x00\x01\x02\x03\xfe\xff\x00\x00" * 10, "data.dat"),
        (b"PK\x03\x04" + b"\x00" * 20, "archive.zip"),
        (b"PK\x03\x04" + b"\x00" * 20, "sheet.xlsx"),
    ],
)
def test_extract_unknown_binary_raises_unsupported_file(buf: bytes, filename: str):
    with pytest.raises(UnsupportedResumeFile) as exc:
        extract_resume_file(buf, filename)
    assert exc.value.code == "unsupported_file"
    assert exc.value.status == 415


def test_extract_utf8_and_utf8_bom_txt():
    content = "Aarav Sharma\r\nSkills:\tPython,\u00a0React\rExperience: 4 years"
    res_plain = extract_resume_file(content.encode("utf-8"), "resume.txt")
    assert res_plain.kind == "txt"
    assert res_plain.method == "txt"
    assert res_plain.text == "Aarav Sharma\nSkills: Python, React\nExperience: 4 years"

    res_bom = extract_resume_file(b"\xef\xbb\xbf" + content.encode("utf-8"), "resume.txt")
    assert res_bom.kind == "txt"
    assert not res_bom.text.startswith("\ufeff")
    assert res_bom.text == res_plain.text


def test_extract_utf16_le_and_be_txt():
    text = "Priya Nair\nSenior Backend Engineer\nBengaluru, India"
    for encoding in ("utf-16-le", "utf-16-be"):
        bom = b"\xff\xfe" if encoding == "utf-16-le" else b"\xfe\xff"
        buf = bom + text.encode(encoding)
        res = extract_resume_file(buf, "resume.txt")
        assert res.kind == "txt"
        assert res.method == "txt"
        assert "Priya Nair" in res.text
        assert "Senior Backend Engineer" in res.text
        assert "\x00" not in res.text


# ---------------------------------------------------------------------------
# 2. rules_extract + normalize_skill_list on realistic multi-section resumes
# ---------------------------------------------------------------------------


def test_rules_extract_realistic_multi_section_resume_without_fabricating_skills():
    resume_text = """Rohan Kulkarni
Senior Backend Engineer
Bengaluru, Karnataka, India
rohan.kulkarni@example.com | +91 98765 43210 | github.com/rohankulkarni

SUMMARY
Backend engineer with 6 years of experience building distributed APIs and data pipelines.

SKILLS
Python, FastAPI, PostgreSQL, Docker, Kubernetes, REST APIs, Redis

WORK EXPERIENCE
Senior Backend Engineer | FinStack Technologies, Bengaluru
Jan 2022 - Present
- Built high-throughput payment APIs using Python and FastAPI.
- Managed PostgreSQL clusters and containerized services with Docker and Kubernetes.

Software Engineer | CloudScale Systems, Pune
Jun 2019 - Dec 2021
- Developed internal microservices and automated CI/CD workflows.

EDUCATION
B.Tech in Computer Science and Engineering
NIT Surathkal
2015 - 2019
"""
    parsed = rules_extract(resume_text, today=date(2026, 1, 1))

    assert parsed["fullName"] == "Rohan Kulkarni"
    assert parsed["email"] == "rohan.kulkarni@example.com"
    assert parsed["phoneE164"] == "+919876543210"
    assert parsed["currentLocation"] == "Bengaluru, Karnataka"
    assert parsed["currentRole"] == "Senior Backend Engineer"

    assert len(parsed["workExperiences"]) == 2
    first_job, second_job = parsed["workExperiences"]
    assert first_job["jobTitle"] == "Senior Backend Engineer"
    assert first_job["company"] == "FinStack Technologies"
    assert first_job["location"] == "Bengaluru"
    assert first_job["endDate"] == "Present"
    assert second_job["jobTitle"] == "Software Engineer"
    assert second_job["company"] == "CloudScale Systems"
    assert second_job["location"] == "Pune"

    assert len(parsed["education"]) >= 1
    edu_blob = " ".join(
        f"{e.get('degree', '')} {e.get('institution', '')} {e.get('field', '')}"
        for e in parsed["education"]
    )
    assert "Computer Science" in edu_blob or "B.Tech" in edu_blob
    assert "NIT Surathkal" in edu_blob

    expected_skills = {"Python", "FastAPI", "PostgreSQL", "Docker", "Kubernetes", "REST APIs", "Redis"}
    assert expected_skills.issubset(set(parsed["skills"]))
    # Ensure unmentioned skills are never fabricated
    for unmentioned in ("Java", "Angular", "Ruby", "PHP", "Swift", "Terraform"):
        assert unmentioned not in parsed["skills"]


def test_normalize_skill_list_aliases_parentheticals_dedupe_and_noise_filtering():
    raw = [
        "reactjs",
        "React.js",
        "py",
        "Python 3",
        "k8s",
        "ms excel",
        "Excel (pivot tables)",
        "SQL (PostgreSQL, SQL Server)",
        "ci/cd",
        "12345",
        "98%",
        "Built scalable backend systems across multiple cloud regions",
        "",
        "   ",
    ]
    normalized = normalize_skill_list(raw)
    assert normalized == [
        "React",
        "Python",
        "Kubernetes",
        "Excel",
        "SQL",
        "PostgreSQL",
        "SQL Server",
        "CI/CD",
    ]


def test_normalize_skill_list_respects_limit():
    raw = [f"Skill{i}" for i in range(60)]
    assert len(normalize_skill_list(raw)) == 40
    assert len(normalize_skill_list(raw, limit=5)) == 5


# ---------------------------------------------------------------------------
# 3. Edge-case phone numbers
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("snippet", "expected_e164", "expected_display"),
    [
        ("Phone: +91 9876543210", "+919876543210", "+91 98765 43210"),
        ("Mobile: +91-98765-43210", "+919876543210", "+91 98765 43210"),
        ("Tel: 09876543210", "+919876543210", "+91 98765 43210"),
        ("Contact: 9876543210", "+919876543210", "+91 98765 43210"),
        ("US Phone: +1 (415) 555-2671", "+14155552671", "+1 415 555 2671"),
        ("US Cell: +1-212-555-0199", "+12125550199", "+1 212 555 0199"),
    ],
)
def test_find_phones_india_and_us_formats(snippet: str, expected_e164: str, expected_display: str):
    phones = find_phones(snippet)
    assert len(phones) == 1
    assert phones[0].e164 == expected_e164
    assert phones[0].display == expected_display


@pytest.mark.parametrize(
    "date_text",
    [
        "2019 - 2023",
        "B.Tech Computer Science (2018 - 2022)",
        "Experience: 2019–2023",
        "Tenure: 2020 - 2024",
    ],
)
def test_date_ranges_not_misread_as_phone(date_text: str):
    assert find_phones(date_text) == []
    parsed = rules_extract(f"Ananya Rao\n{date_text}\nSKILLS\nPython")
    assert parsed["phone"] == ""
    assert parsed["phoneE164"] == ""


# ---------------------------------------------------------------------------
# 4. apply_company_places in merge.py
# ---------------------------------------------------------------------------


def test_apply_company_places_splits_city_without_inventing_employers():
    extract = {
        "fullName": "Kiran Mehta",
        "workExperiences": [
            {"jobTitle": "Software Engineer", "company": "Acme Corp, Bengaluru", "location": ""},
            {"jobTitle": "Intern", "company": "Beta Labs, Hyderabad", "location": "Remote"},
        ],
    }
    cleaned = apply_company_places(extract)

    assert len(cleaned["workExperiences"]) == 2
    assert cleaned["workExperiences"][0] == {
        "jobTitle": "Software Engineer",
        "company": "Acme Corp",
        "location": "Bengaluru",
    }
    # Existing non-empty location is preserved; company still has trailing city stripped
    assert cleaned["workExperiences"][1] == {
        "jobTitle": "Intern",
        "company": "Beta Labs",
        "location": "Remote",
    }
    # Original input dict is not mutated
    assert extract["workExperiences"][0]["company"] == "Acme Corp, Bengaluru"


def test_apply_company_places_handles_empty_and_invalid_inputs():
    assert apply_company_places(None) == {}
    assert apply_company_places({}) == {}
    no_jobs = {"fullName": "Test", "workExperiences": None}
    assert apply_company_places(no_jobs) == no_jobs

    unknown_tail = {
        "workExperiences": [
            {"jobTitle": "Analyst", "company": "Acme Corp, Division B", "location": ""},
            {"jobTitle": "Clerk", "company": "", "location": ""},
        ]
    }
    res = apply_company_places(unknown_tail)
    assert len(res["workExperiences"]) == 2
    assert res["workExperiences"][0]["company"] == "Acme Corp, Division B"
    assert res["workExperiences"][0]["location"] == ""
    assert res["workExperiences"][1]["company"] == ""
