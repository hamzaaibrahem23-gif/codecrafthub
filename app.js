const express = require("express");
const fs = require("fs/promises");
const path = require("path");

const app = express();
const PORT = 5000;

// The JSON file will be created in the same directory as this app.js file.
const DATA_FILE = path.join(__dirname, "courses.json");

// Allowed values for a course's status.
const ALLOWED_STATUSES = [
  "Not Started",
  "In Progress",
  "Completed"
];

// Middleware that allows Express to read JSON request bodies.
app.use(express.json());

/*
  Custom error class.

  This lets us attach an HTTP status code to errors and return
  a helpful response to the API client.
*/
class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

/*
  Create courses.json if it does not already exist.

  The file starts with an empty array because courses will be stored
  as an array of objects.
*/
async function initializeDataFile() {
  try {
    await fs.access(DATA_FILE);
  } catch (error) {
    // If the file does not exist, create it.
    if (error.code === "ENOENT") {
      try {
        await fs.writeFile(DATA_FILE, "[]", "utf8");
        console.log("Created courses.json");
      } catch (writeError) {
        throw new AppError(
          500,
          `Unable to create courses.json: ${writeError.message}`
        );
      }
    } else {
      throw new AppError(
        500,
        `Unable to access courses.json: ${error.message}`
      );
    }
  }
}

/*
  Read and parse all courses from courses.json.
*/
async function readCourses() {
  try {
    const fileContents = await fs.readFile(DATA_FILE, "utf8");

    // If the file is empty, treat it as an empty course list.
    if (!fileContents.trim()) {
      return [];
    }

    const courses = JSON.parse(fileContents);

    // Make sure the JSON file contains an array.
    if (!Array.isArray(courses)) {
      throw new AppError(
        500,
        "courses.json must contain a JSON array"
      );
    }

    return courses;
  } catch (error) {
    // Preserve errors that already have an HTTP status code.
    if (error instanceof AppError) {
      throw error;
    }

    // JSON.parse errors usually mean the file contains invalid JSON.
    if (error instanceof SyntaxError) {
      throw new AppError(
        500,
        "courses.json contains invalid JSON"
      );
    }

    throw new AppError(
      500,
      `Unable to read courses.json: ${error.message}`
    );
  }
}

/*
  Save the complete courses array to courses.json.
*/
async function writeCourses(courses) {
  try {
    const jsonData = JSON.stringify(courses, null, 2);

    await fs.writeFile(DATA_FILE, jsonData, "utf8");
  } catch (error) {
    throw new AppError(
      500,
      `Unable to write courses.json: ${error.message}`
    );
  }
}

/*
  Validate that a value is a real date in YYYY-MM-DD format.

  The regular expression checks the format. The Date check prevents
  invalid dates such as 2026-02-31.
*/
function isValidDate(value) {
  if (typeof value !== "string") {
    return false;
  }

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;

  if (!datePattern.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/*
  Validate the request body for creating or updating a course.

  All course fields are required for POST and PUT requests.
*/
function validateCourseBody(body) {
  const errors = [];

  if (
    !body.name ||
    typeof body.name !== "string" ||
    body.name.trim() === ""
  ) {
    errors.push("name is required");
  }

  if (
    !body.description ||
    typeof body.description !== "string" ||
    body.description.trim() === ""
  ) {
    errors.push("description is required");
  }

  if (!body.target_date) {
    errors.push("target_date is required");
  } else if (!isValidDate(body.target_date)) {
    errors.push("target_date must use the format YYYY-MM-DD");
  }

  if (!body.status) {
    errors.push("status is required");
  } else if (!ALLOWED_STATUSES.includes(body.status)) {
    errors.push(
      `status must be one of: ${ALLOWED_STATUSES.join(", ")}`
    );
  }

  return errors;
}

/*
  POST /api/courses

  Add a new course.
*/
app.post("/api/courses", async (req, res, next) => {
  try {
    const validationErrors = validateCourseBody(req.body);

    if (validationErrors.length > 0) {
      throw new AppError(400, validationErrors.join("; "));
    }

    const courses = await readCourses();

    /*
      Generate the next ID.

      Starting with 1 means the first course gets ID 1.
      Using the highest existing ID plus 1 prevents ID reuse after deletion.
    */
    const highestId = courses.reduce((highest, course) => {
      return Math.max(highest, Number(course.id) || 0);
    }, 0);

    const newCourse = {
      id: highestId + 1,
      name: req.body.name.trim(),
      description: req.body.description.trim(),
      target_date: req.body.target_date,
      status: req.body.status,
      created_at: new Date().toISOString()
    };

    courses.push(newCourse);
    await writeCourses(courses);

    res.status(201).json({
      message: "Course created successfully",
      course: newCourse
    });
  } catch (error) {
    next(error);
  }
});

/*
  GET /api/courses

  Return all courses.
*/
app.get("/api/courses", async (req, res, next) => {
  try {
    const courses = await readCourses();

    res.status(200).json(courses);
  } catch (error) {
    next(error);
  }
});

/*
  GET /api/courses/:id

  Return one course by its numeric ID.
*/
app.get("/api/courses/:id", async (req, res, next) => {
  try {
    const courseId = Number(req.params.id);

    if (!Number.isInteger(courseId) || courseId < 1) {
      throw new AppError(400, "Course ID must be a positive integer");
    }

    const courses = await readCourses();
    const course = courses.find((item) => item.id === courseId);

    if (!course) {
      throw new AppError(404, "Course not found");
    }

    res.status(200).json(course);
  } catch (error) {
    next(error);
  }
});

/*
  PUT /api/courses/:id

  Update all editable fields of an existing course.

  The original id and created_at values are preserved.
*/
app.put("/api/courses/:id", async (req, res, next) => {
  try {
    const courseId = Number(req.params.id);

    if (!Number.isInteger(courseId) || courseId < 1) {
      throw new AppError(400, "Course ID must be a positive integer");
    }

    const validationErrors = validateCourseBody(req.body);

    if (validationErrors.length > 0) {
      throw new AppError(400, validationErrors.join("; "));
    }

    const courses = await readCourses();
    const courseIndex = courses.findIndex(
      (course) => course.id === courseId
    );

    if (courseIndex === -1) {
      throw new AppError(404, "Course not found");
    }

    const existingCourse = courses[courseIndex];

    const updatedCourse = {
      id: existingCourse.id,
      name: req.body.name.trim(),
      description: req.body.description.trim(),
      target_date: req.body.target_date,
      status: req.body.status,
      created_at: existingCourse.created_at
    };

    courses[courseIndex] = updatedCourse;
    await writeCourses(courses);

    res.status(200).json({
      message: "Course updated successfully",
      course: updatedCourse
    });
  } catch (error) {
    next(error);
  }
});

/*
  DELETE /api/courses/:id

  Delete a course by ID.
*/
app.delete("/api/courses/:id", async (req, res, next) => {
  try {
    const courseId = Number(req.params.id);

    if (!Number.isInteger(courseId) || courseId < 1) {
      throw new AppError(400, "Course ID must be a positive integer");
    }

    const courses = await readCourses();
    const courseIndex = courses.findIndex(
      (course) => course.id === courseId
    );

    if (courseIndex === -1) {
      throw new AppError(404, "Course not found");
    }

    const deletedCourse = courses[courseIndex];

    courses.splice(courseIndex, 1);
    await writeCourses(courses);

    res.status(200).json({
      message: "Course deleted successfully",
      course: deletedCourse
    });
  } catch (error) {
    next(error);
  }
});

/*
  Handle invalid JSON request bodies.

  For example, this catches malformed JSON sent to a POST request.
*/
app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({
      error: "Request body contains invalid JSON"
    });
  }

  next(error);
});

/*
  Central error-handling middleware.

  All errors from the routes eventually arrive here.
*/
app.use((error, req, res, next) => {
  console.error(error);

  const statusCode = error.statusCode || 500;

  res.status(statusCode).json({
    error:
      statusCode === 500
        ? "Internal server error"
        : error.message
  });
});

/*
  Initialize the JSON file before starting the server.
*/
async function startServer() {
  try {
    await initializeDataFile();

    app.listen(PORT, () => {
      console.log(`CodeCraftHub API is running on port ${PORT}`);
      console.log(`http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Unable to start server:", error.message);
    process.exit(1);
  }
}

startServer();