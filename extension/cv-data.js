// Sagar Gupta — CV Data (updated from newCV.pdf / main.tex)
const CV_DATA = {
  name: "Sagar Gupta",
  title: "Backend Tech Lead",
  summary: `Backend Tech Lead with 7+ years of experience designing and building secure, scalable backend systems and distributed platforms. Currently leading a large-scale government data integration and identity resolution initiative, processing 6.6 crore records across 12 welfare schemes to establish a unified citizen registry. Strong expertise in Java, Spring Boot, microservices, AWS and platform modernization, with experience delivering authentication systems, cloud migrations and engineering process improvements in regulated banking environments.`,

  experience: [
    {
      role: "Tech Lead",
      company: "Beehyv",
      location: "Hyderabad",
      duration: "Aug 2026 — Present",
      highlights: [
        "Led identity resolution across 12 Punjab Government welfare schemes, processing 6.6 crore records to reconcile duplicate citizen identities across departmental datasets.",
        "Designed and implemented data transformation and identity-matching workflows using dbt, ClickHouse, deterministic and fuzzy matching techniques across heterogeneous datasets.",
        "Established a reconciled population of 2.80 crore individuals through multi-stage deduplication, including 1.98 crore distinct Aadhaar holders, with end-to-end traceability from published statistics to underlying source records.",
        "Owned architecture decisions, code reviews, delivery planning and stakeholder coordination."
      ]
    },
    {
      role: "Backend Engineer",
      company: "Barclays",
      location: "Pune",
      duration: "Jul 2019 — Aug 2026",
      highlights: [
        "Delivered app-based 2FA for Barclays Online Banking, replacing legacy PINsentry hardware. Improved authentication speed and user experience via push-based real-time approvals, delivering £6M savings over 5 years.",
        "Led CI/CD modernization by migrating build and deployment pipelines from Jenkins to GitLab CI, introducing automated quality, security (Veracode and SBOM checks), and compliance gates that improved release stability and developer productivity.",
        "Led modernization of legacy Java and Spring Boot services, improving application performance by 50% (3s→1.5s) while maintaining backward compatibility and supporting scalable microservices adoption.",
        "Implemented mutation testing using PIT (Java) and Stryker (React), strengthening test effectiveness and improving defect detection across backend and frontend applications.",
        "Created a separate journey to support accessibility and vulnerability requirements, enabling customers to receive bank statements in Braille, large print, and audio formats.",
        "Implemented a 'Go Paperless' interstitial page prompting customers to switch from paper statements to digital delivery, reducing paper costs by ~£200K/year.",
        "Led cloud migration of authentication microservices to AWS, implementing cloud-native stateless services that improved scalability, high availability, and deployment reliability.",
        "Enabled reuse of an existing React application by exposing stable, backward-compatible backend APIs and integrating them into a mobile WebView flow."
      ]
    }
  ],

  education: {
    institute: "Indian Institute of Technology, Kharagpur",
    degree: "Dual Degree (B.Tech + M.Tech), Industrial Engineering",
    duration: "2014 — 2019"
  },

  skills: {
    languages: ["Java 8", "Java 17", "JavaScript", "Python", "SQL"],
    backend: ["Spring Boot", "Spring MVC", "Spring Security", "Spring Data JPA", "Hibernate", "REST APIs", "Microservices"],
    data_messaging: ["dbt", "PostgreSQL", "ClickHouse", "MySQL", "Redis", "Kafka", "RabbitMQ"],
    cloud_devops: ["AWS", "Docker", "Kubernetes", "GitLab CI", "Jenkins"],
    build_package: ["Gradle", "Maven", "npm", "pip"],
    testing_observability: ["JUnit", "Mockito", "PIT", "Stryker", "Splunk", "ELK Stack"]
  },

  allSkillsFlat: [
    "Java", "Java 8", "Java 17", "JavaScript", "Python", "SQL",
    "Spring Boot", "Spring MVC", "Spring Security", "Spring Data JPA", "Hibernate", "REST APIs", "Microservices",
    "dbt", "PostgreSQL", "ClickHouse", "MySQL", "Redis", "Kafka", "RabbitMQ",
    "AWS", "Docker", "Kubernetes", "GitLab CI", "Jenkins",
    "Gradle", "Maven", "npm", "pip",
    "JUnit", "Mockito", "PIT", "Stryker", "Splunk", "ELK Stack"
  ]
};
