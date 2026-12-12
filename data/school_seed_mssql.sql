-- SQL Server 练习库 SchoolPractice。只重建这个库里的练习表，不要对 School 实验库执行。
IF DB_ID(N'SchoolPractice') IS NULL
BEGIN
  CREATE DATABASE SchoolPractice;
END
GO
USE SchoolPractice;
GO

IF OBJECT_ID(N'dbo.choices', N'U') IS NOT NULL DROP TABLE dbo.choices;
IF OBJECT_ID(N'dbo.courses', N'U') IS NOT NULL DROP TABLE dbo.courses;
IF OBJECT_ID(N'dbo.teachers', N'U') IS NOT NULL DROP TABLE dbo.teachers;
IF OBJECT_ID(N'dbo.students', N'U') IS NOT NULL DROP TABLE dbo.students;
GO

CREATE TABLE dbo.students (
  sid VARCHAR(10) NOT NULL PRIMARY KEY,
  sname VARCHAR(30) NOT NULL,
  gender VARCHAR(10) NULL,
  grade INT NULL,
  major VARCHAR(30) NULL
);

CREATE TABLE dbo.teachers (
  tid VARCHAR(10) NOT NULL PRIMARY KEY,
  tname VARCHAR(30) NOT NULL,
  salary INT NULL,
  title VARCHAR(30) NULL
);

CREATE TABLE dbo.courses (
  cid VARCHAR(10) NOT NULL PRIMARY KEY,
  cname VARCHAR(30) NOT NULL,
  hour INT NULL,
  tid VARCHAR(10) NULL REFERENCES dbo.teachers(tid)
);

CREATE TABLE dbo.choices (
  sid VARCHAR(10) NOT NULL REFERENCES dbo.students(sid),
  cid VARCHAR(10) NOT NULL REFERENCES dbo.courses(cid),
  score DECIMAL(6,2) NULL,
  PRIMARY KEY (sid, cid)
);
GO

INSERT INTO dbo.students (sid, sname, gender, grade, major) VALUES
 ('1001', 'Alice', 'F', 2022, 'CS'),
 ('1002', 'Bob', 'M', 2022, 'CS'),
 ('1003', 'Carol', 'F', 2023, 'Math'),
 ('1004', 'Dave', 'M', 2021, 'CS'),
 ('1005', 'Eve', 'F', 2023, 'Physics'),
 ('1006', 'Frank', 'M', 2022, 'Math'),
 ('1007', 'Grace', 'F', 2021, 'CS'),
 ('1008', 'Heidi', 'F', 2023, 'CS');

INSERT INTO dbo.teachers (tid, tname, salary, title) VALUES
 ('T01', 'Prof. Lin', 18000, 'Professor'),
 ('T02', 'Dr. Wang', 12000, 'Associate'),
 ('T03', 'Ms. Chen', 9000, 'Lecturer'),
 ('T04', 'Mr. Zhao', 15000, 'Professor');

INSERT INTO dbo.courses (cid, cname, hour, tid) VALUES
 ('C01', 'Java', 64, 'T01'),
 ('C02', 'C++', 72, 'T02'),
 ('C03', 'Database', 80, 'T01'),
 ('C04', 'Networks', 56, 'T03'),
 ('C05', 'OS', 64, 'T04'),
 ('C06', 'Algorithms', 88, 'T02');

INSERT INTO dbo.choices (sid, cid, score) VALUES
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
GO
