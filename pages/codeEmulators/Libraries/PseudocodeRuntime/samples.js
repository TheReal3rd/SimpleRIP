export const SAMPLES = [
  {
    name: 'Hello',
    code: `// Press Run or Ctrl+Enter. Escape stops the program.
// Open Help for the language.

name ← INPUT("Enter your name: ")
OUTPUT "Hello", name

age ← INT(INPUT("How old are you? "))
IF age >= 18 THEN
  OUTPUT "You are an adult."
ELSE
  OUTPUT "You are", 18 - age, "years from 18."
END IF
`,
  },
  {
    name: 'Decisions',
    code: `score ← INT(INPUT("Test score: "))

IF score >= 90 THEN
  grade ← "A"
ELSE IF score >= 80 THEN
  grade ← "B"
ELSE IF score >= 70 THEN
  grade ← "C"
ELSE IF score >= 60 THEN
  grade ← "D"
ELSE
  grade ← "F"
END IF

OUTPUT "Grade:", grade
`,
  },
  {
    name: 'Loops',
    code: `OUTPUT "Counting"
FOR i FROM 1 TO 5
  OUTPUT i
END FOR

total ← 0
n ← 1
WHILE n <= 5
  total ← total + n
  n ← n + 1
END WHILE
OUTPUT "Sum of 1 to 5 is", total

OUTPUT "FizzBuzz"
FOR i FROM 1 TO 20
  IF i MOD 15 = 0 THEN
    OUTPUT "FizzBuzz"
  ELSE IF i MOD 3 = 0 THEN
    OUTPUT "Fizz"
  ELSE IF i MOD 5 = 0 THEN
    OUTPUT "Buzz"
  ELSE
    OUTPUT i
  END IF
END FOR
`,
  },
  {
    name: 'Functions',
    code: `FUNCTION factorial(n)
  IF n <= 1 THEN
    RETURN 1
  END IF
  RETURN n * factorial(n - 1)
END FUNCTION

PROCEDURE announce(label, value)
  OUTPUT label, value
END PROCEDURE

CALL announce("5! =", factorial(5))
`,
  },
  {
    name: 'Lists',
    code: `// Indexes start at 0.
scores ← [18, 24, 15, 30]
best ← scores[0]
FOR EACH score IN scores
  IF score > best THEN
    best ← score
  END IF
END FOR
OUTPUT "Best score:", best
OUTPUT "How many:", LENGTH(scores)

words ← []
APPEND(words, "pseudocode")
APPEND(words, "runs")
OUTPUT words
OUTPUT UPPER(words[0])
`,
  },
  {
    name: 'Guess',
    code: `secret ← RANDOM(1, 50)
tries ← 0
OUTPUT "Guess the number from 1 to 50."

REPEAT
  guess ← INT(INPUT("Your guess: "))
  tries ← tries + 1
  IF guess < secret THEN
    OUTPUT "Too low."
  ELSE IF guess > secret THEN
    OUTPUT "Too high."
  ELSE
    OUTPUT "Correct in", tries, "tries."
  END IF
UNTIL guess = secret
`,
  },
];
