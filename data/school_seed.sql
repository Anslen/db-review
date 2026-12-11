PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS choices;
DROP TABLE IF EXISTS courses;
DROP TABLE IF EXISTS teachers;
DROP TABLE IF EXISTS students;
DROP VIEW IF EXISTS v_student_scores;

CREATE TABLE students (
  sid TEXT PRIMARY KEY,
  sname TEXT NOT NULL,
  gender TEXT,
  grade INTEGER,
  major TEXT
);

CREATE TABLE teachers (
  tid TEXT PRIMARY KEY,
  tname TEXT NOT NULL,
  salary REAL,
  title TEXT
);

CREATE TABLE courses (
  cid TEXT PRIMARY KEY,
  cname TEXT NOT NULL,
  hour INTEGER,
  tid TEXT REFERENCES teachers(tid)
);

CREATE TABLE choices (
  sid TEXT NOT NULL REFERENCES students(sid),
  cid TEXT NOT NULL REFERENCES courses(cid),
  score REAL,
  PRIMARY KEY (sid, cid)
);

INSERT INTO students (sid, sname, gender, grade, major) VALUES
 ('1001', 'Alice', 'F', 2022, 'CS'),
 ('1002', 'Bob', 'M', 2022, 'CS'),
 ('1003', 'Carol', 'F', 2023, 'Math'),
 ('1004', 'Dave', 'M', 2021, 'CS'),
 ('1005', 'Eve', 'F', 2023, 'Physics'),
 ('1006', 'Frank', 'M', 2022, 'Math'),
 ('1007', 'Grace', 'F', 2021, 'CS'),
 ('1008', 'Heidi', 'F', 2023, 'CS');

INSERT INTO teachers (tid, tname, salary, title) VALUES
 ('T01', 'Prof. Lin', 18000, 'Professor'),
 ('T02', 'Dr. Wang', 12000, 'Associate'),
 ('T03', 'Ms. Chen', 9000, 'Lecturer'),
 ('T04', 'Mr. Zhao', 15000, 'Professor');

INSERT INTO courses (cid, cname, hour, tid) VALUES
 ('C01', 'Java', 64, 'T01'),
 ('C02', 'C++', 72, 'T02'),
 ('C03', 'Database', 80, 'T01'),
 ('C04', 'Networks', 56, 'T03'),
 ('C05', 'OS', 64, 'T04'),
 ('C06', 'Algorithms', 88, 'T02');

INSERT INTO choices (sid, cid, score) VALUES
 ('1001', 'C01', 88),
 ('1001', 'C03', 92),
 ('1001', 'C02', 75),
 ('1002', 'C01', 60),
 ('1002', 'C04', 55),
 ('1002', 'C05', 70),
 ('1003', 'C02', 95),
 ('1003', 'C06', 90),
 ('1004', 'C01', 45),
 ('1004', 'C03', 58),
 ('1004', 'C05', 66),
 ('1004', 'C06', 72),
 ('1005', 'C04', NULL),
 ('1005', 'C03', 81),
 ('1006', 'C02', 77),
 ('1006', 'C01', 84),
 ('1007', 'C03', 99),
 ('1007', 'C06', 93),
 ('1007', 'C05', 85),
 ('1008', 'C01', 50),
 ('1008', 'C04', 62);
