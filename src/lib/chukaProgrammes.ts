export type ProgrammeGroup = { label: string; courses: string[] };

// Programme titles are transcribed from Chuka University's official 2026-updated student handbook.
// Upcoming programmes are omitted until the University lists them as active offerings.
export const CHUKA_PROGRAMMES: Record<string, ProgrammeGroup[]> = {
  'Faculty of Agriculture': [
    { label: 'Certificate', courses: ['Certificate in Animal Health and Production'] },
    { label: 'Diploma', courses: [
      'Diploma in Animal Health and Production', 'Diploma in Meat Science and Technology',
      'Diploma in Agriculture and Rural Development', 'Diploma in Horticulture',
      'Diploma in Farm Resources Management', 'Diploma in Agricultural Education and Extension',
    ] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Science in Animal Science', 'Bachelor of Science in Animal Products Technology',
      'Bachelor of Science in Agriculture', 'Bachelor of Science in Horticulture',
      'Bachelor of Science in Agricultural Economics', 'Bachelor of Agribusiness Management',
      'Bachelor of Science in Agricultural Education and Extension',
      'Bachelor of Science in Food Science and Technology',
    ] },
    { label: 'Masters', courses: [
      'Master of Science in Animal Nutrition', 'Master of Science in Animal Breeding and Genomics',
      'Master of Science in Agronomy', 'Master of Science in Crop Protection',
      'Master of Science in Dryland Agriculture', 'Master of Science in Plant Breeding',
      'Master of Science in Soil Science', 'Master of Science in Horticulture',
      'Master of Science in Plant Biotechnology', 'Master of Science in Agricultural Economics',
      'Master of Science in Agribusiness Management', 'Master of Science in Agricultural Education',
      'Master of Science in Agricultural Extension', 'Master of Science in Food Science and Technology',
    ] },
    { label: 'PhD', courses: [
      'PhD in Animal Science', 'PhD in Animal Nutrition', 'PhD in Agronomy', 'PhD in Crop Protection',
      'PhD in Dryland Agriculture', 'PhD in Plant Breeding', 'PhD in Soil Science', 'PhD in Horticulture',
      'PhD in Plant Biotechnology', 'PhD in Agricultural Economics', 'PhD in Agribusiness Management',
      'PhD in Agricultural Education', 'PhD in Agricultural Extension', 'PhD in Food Science',
    ] },
  ],
  'Faculty of Business Studies': [
    { label: 'Certificate', courses: [
      'Certificate in Business Management', 'Certificate in Human Resource Management',
      'Certificate in Insurance and Risk Management', 'Certificate in Entrepreneurship and Enterprise Management',
      'Certificate in Sales and Marketing', 'Certificate in Procurement and Logistics Management',
      'Certificate in Cooperative Management',
    ] },
    { label: 'Diploma', courses: [
      'Diploma in Business Management', 'Diploma in Human Resource Management',
      'Diploma in Insurance and Risk Management', 'Diploma in Entrepreneurship and Enterprise Management',
      'Diploma in Sales and Marketing', 'Diploma in Procurement and Logistics Management',
      'Diploma in Accounting', 'Diploma in Cooperative Management',
    ] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Commerce', 'Bachelor of Entrepreneurship and Enterprise Management',
      'Bachelor of Science in Human Resource Management', 'Bachelor of Procurement and Logistics Management',
      'Bachelor of Cooperative Management', 'Bachelor of Science in Accounting', 'Bachelor of Science in Finance',
    ] },
    { label: 'Masters', courses: [
      'Master of Business Administration', 'Master of Science in Entrepreneurship and Enterprise Management',
      'Master of Procurement and Logistics Management', 'Master of Science in Finance',
      'Master of Science in Accounting', 'Master of Science in Cooperative Management',
      'Master of Science in Operations Management',
    ] },
    { label: 'PhD', courses: [
      'Doctor of Philosophy in Business and Management',
      'Doctor of Philosophy in Entrepreneurship and Enterprise Management',
      'Doctor of Philosophy in Supply Chain Management', 'Doctor of Philosophy in Finance',
      'Doctor of Philosophy in Accounting',
    ] },
  ],
  'Faculty of Education and Resources Development': [
    { label: 'Certificate', courses: ['Certificate in Early Childhood Education'] },
    { label: 'Diploma', courses: [
      'Diploma in Education (Primary Option)', 'Diploma in Education (Secondary Option)',
      'Diploma in Early Childhood Education', 'Postgraduate Diploma in Education',
    ] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Education (Arts Education)', 'Bachelor of Education (Primary Option)',
      'Bachelor of Education (Science Education)', 'Bachelor of Education in Early Childhood Development',
    ] },
    { label: 'Masters', courses: [
      'Master of Education in Curriculum and Instruction', 'Master of Education in Educational Foundations',
      'Master of Education in Educational Management', 'Master of Education in Guidance and Counselling',
      'Master of Education in Science Education', 'Master of Education in Educational Psychology',
      'Master of Education in Arts Education',
    ] },
    { label: 'PhD', courses: [
      'PhD in Science Education', 'PhD in Educational Management', 'PhD in Guidance and Counselling',
      'PhD in Educational Foundations', 'PhD in Educational Psychology',
      'PhD in Early Childhood Development', 'PhD in Curriculum and Instruction',
    ] },
  ],
  'Faculty of Environmental Studies and Resources Development': [
    { label: 'Certificate', courses: ['Certificate in Hospitality and Tourism Management'] },
    { label: 'Diploma', courses: ['Diploma in Tourism and Hotel Management'] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Science in Environmental Science', 'Bachelor of Science in Natural Resources Management',
      'Bachelor of Science in Wildlife Enterprise and Management', 'Bachelor of Science in Ecotourism',
      'Bachelor of Tourism Management', 'Bachelor of Hotel Management',
    ] },
    { label: 'Masters', courses: [
      'Master of Science in Environmental Science', 'Master of Science in Natural Resources Management',
      'Master of Science in Wildlife Management', 'Masters in Hotel Management', 'Masters in Tourism Management',
    ] },
    { label: 'PhD', courses: [
      'PhD in Environmental Science', 'PhD in Tourism Management', 'PhD in Wildlife Management',
      'PhD in Hospitality Management',
    ] },
  ],
  'Faculty of Humanities and Social Sciences': [
    { label: 'Certificate', courses: [
      'Certificate in Leadership and Public Administration', 'Certificate in Disaster Management',
      'Certificate in Project Planning and Management', 'Certificate in Social Work',
      'Certificate in Community Development', 'Certificate in Criminology and Security Studies',
      'Certificate in French Language Literacy', 'Elementary Certificate in French Language',
      'Certificate in Conflict Resolution and Management',
    ] },
    { label: 'Diploma', courses: [
      'Diploma in Leadership and Public Administration', 'Diploma in Disaster Management',
      'Diploma in Project Planning and Management', 'Diploma in Social Work',
      'Diploma in Community Development', 'Diploma in Criminology and Security Studies',
      'Diploma in Journalism and Mass Communication', 'Diploma in Counselling Psychology',
    ] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Arts in Project Planning and Management', 'Bachelor of Arts in Sociology',
      'Bachelor of Science in Community Development', 'Bachelor of Arts in Criminology and Security Studies',
      'Bachelor of Arts in Journalism and Mass Communication', 'Bachelor of Arts (General)',
      'Bachelor of Arts in Communication Studies', 'Bachelor of Arts in Linguistics and Literature',
      'Bachelor of Arts (Mathematics and Economics)', 'Bachelor of Arts in History and Economics',
      'Bachelor of Arts in Kiswahili and Communication', 'Bachelor of Arts in Kiswahili and Geography',
      'Bachelor of Arts in Geography and Economics', 'Bachelor of Arts in Philosophy',
      'Bachelor of Arts in Religious Studies', 'Bachelor of Arts in Economics and Sociology',
      'Bachelor of Science in Economics and Statistics', 'Bachelor of Science in Information Science',
      'Bachelor of Psychology', 'Bachelor of Arts in Government and International Relations',
      'Bachelor of Arts in French and Sociology',
    ] },
    { label: 'Masters', courses: [
      'Master of Arts in Sociology', 'Master of Science in Community Development',
      'Master of Arts in Criminology and Security Studies', 'Master of Journalism and Mass Communication',
      'Master of Arts in English Language and Linguistics', 'Master of Arts in Literature',
      'Master of Arts in History', 'Master of Arts in Kiswahili', 'Master of Arts in Geography',
      'Master of Arts in Philosophy', 'Master of Arts in Religious Studies', 'Master of Science in Economics',
      'Master of Science in Information Science', 'Masters in Counselling Psychology',
    ] },
    { label: 'PhD', courses: [
      'Doctor of Philosophy in Sociology', 'Doctor of Philosophy in Community Development',
      'Doctor of Philosophy in Criminology and Security Studies',
      'Doctor of Philosophy in Communication and Mass Media', 'Doctor of Philosophy in Linguistics',
      'Doctor of Philosophy in Literature', 'Doctor of Philosophy in History',
      'Doctor of Philosophy in Kiswahili', 'Doctor of Philosophy in Geography',
      'Doctor of Philosophy in Philosophy', 'Doctor of Philosophy in Religious Studies',
      'Doctor of Philosophy in Counselling Psychology',
    ] },
  ],
  'Faculty of Science & Technology': [
    { label: 'Certificate', courses: ['Certificate in Computer Science', 'Certificate in Computer Literacy'] },
    { label: 'Diploma', courses: ['Diploma in Computer Science'] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Science (Computer Science)', 'Bachelor of Science (Applied Computer Science)',
      'Bachelor of Science (General)', 'Bachelor of Science (Biochemistry)',
      'Bachelor of Science (Biomedical Science and Technology)', 'Bachelor of Science (Mathematics)',
      'Bachelor of Science in Applied Statistics', 'Bachelor of Science (Actuarial Science)',
      'Bachelor of Science (Chemistry)', 'Bachelor of Science (Industrial Chemistry)',
      'Bachelor of Science (Physics)', 'Bachelor of Science in Engineering Physics',
      'Bachelor of Science in Mining Physics (Geophysics)', 'Bachelor of Science (Biology)',
      'Bachelor of Science in Fisheries and Aquaculture',
      'Bachelor of Science in Microbiology and Biotechnology',
    ] },
    { label: 'Masters', courses: [
      'Masters in Chemistry', 'Master of Science in Biochemistry',
      'Master of Science in Botany (Plant Pathology)', 'Master of Science in Microbiology and Biotechnology',
      'Master of Science in Applied Mathematics', 'Master of Science in Pure Mathematics',
      'Master of Science in Applied Statistics / Statistics', 'Master of Science in Physics',
      'Master of Science in Medical Physics', 'Master of Science in Computer Science',
    ] },
    { label: 'PhD', courses: [
      'PhD in Chemistry', 'PhD in Applied Mathematics', 'PhD in Pure Mathematics',
      'PhD in Applied Statistics / Statistics', 'PhD in Zoology', 'PhD in Animal Physiology (Zoology)',
      'PhD in Botany', 'PhD in Physics', 'PhD in Medical Physics', 'PhD in Biochemistry',
      'PhD in Microbiology and Biotechnology',
    ] },
  ],
  'Faculty of Engineering': [
    { label: 'Diploma', courses: [
      'Diploma in Architecture', 'Diploma in Building Engineering',
      'Diploma in Electrical and Electronics Engineering', 'Diploma in Mechanical Engineering',
      'Diploma in Civil Engineering',
    ] },
    { label: 'Undergraduate', courses: ['Bachelor of Science in Electrical and Electronics Engineering'] },
  ],
  'School of Nursing and Public Health': [
    { label: 'Diploma', courses: ['Diploma in Public Health'] },
    { label: 'Undergraduate', courses: [
      'Bachelor of Public Health (Pre-Service)', 'Bachelor of Science in Human Nutrition and Dietetics',
      'Bachelor of Science in Health Records and Information Management',
      'Bachelor of Science in Nursing (Basic)', 'Bachelor of Science in Nursing (Upgrading)',
    ] },
    { label: 'Masters', courses: ['Master of Science in Nursing'] },
  ],
  'School of Law': [
    { label: 'Undergraduate', courses: ['Bachelor of Laws (LLB)'] },
  ],
};

export const CHUKA_FACULTIES = Object.keys(CHUKA_PROGRAMMES);
